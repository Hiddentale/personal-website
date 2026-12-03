// Schwarzschild radius: the event horizon. The black shadow appears about 2.6x larger because
// light passing within the photon sphere (1.5x) spirals in.
const HOLE_RS = 0.35;
// Rays are only bent inside this sphere. Lensing fades smoothly to zero at its edge because
// rays grazing the sphere spend almost no distance inside it.
const LENS_RADIUS = 6;
// The innermost stable orbit (3x the horizon) is where real accretion disks end
const DISK_INNER = 3 * HOLE_RS;
// Kept inside the smallest ring (radius 3) so the ring never cuts through the disk
const DISK_OUTER = 2.4;
// Tilts the disk toward the camera so it is seen just from above, as in Interstellar
const DISK_TILT = 0.12;
const DISK_BRIGHTNESS = 2.2;
const DISK_OPACITY = 0.9;
const DISK_HOT = [1.0, 0.93, 0.82];
const DISK_COOL = [1.0, 0.45, 0.15];
const DISK_BAND_FREQUENCY = 14;
// Angular speed at the inner edge in radians per second; outer parts orbit slower (Kepler)
const DISK_SPIN = 0.6;
// Step length as a fraction of the distance to the hole: fine steps where bending is strong
const STEP_SCALE = 0.04;
const MAX_STEPS = 400;
// Escaped rays look up the scene image at this distance along their bent direction. An
// unbent ray lands on its own pixel at any distance, so lensing blends in seamlessly.
const LENS_SAMPLE_DISTANCE = 8;

function glslFloat(x) {
    return Number(x).toFixed(5);
}

function glslVec3([x, y, z]) {
    return `vec3(${glslFloat(x)}, ${glslFloat(y)}, ${glslFloat(z)})`;
}

function computeDiskBasis() {
    const normal = new THREE.Vector3(0, Math.cos(DISK_TILT), Math.sin(DISK_TILT));
    const u = new THREE.Vector3(1, 0, 0);
    const w = new THREE.Vector3().crossVectors(normal, u);
    return { normal: normal.toArray(), u: u.toArray(), w: w.toArray() };
}

function createLensShaderSource() {
    const disk = computeDiskBasis();
    return `
        #define RS ${glslFloat(HOLE_RS)}
        #define LENS_RADIUS ${glslFloat(LENS_RADIUS)}
        #define DISK_INNER ${glslFloat(DISK_INNER)}
        #define DISK_OUTER ${glslFloat(DISK_OUTER)}
        #define DISK_BRIGHTNESS ${glslFloat(DISK_BRIGHTNESS)}
        #define DISK_OPACITY ${glslFloat(DISK_OPACITY)}
        #define DISK_HOT ${glslVec3(DISK_HOT)}
        #define DISK_COOL ${glslVec3(DISK_COOL)}
        #define DISK_BAND_FREQUENCY ${glslFloat(DISK_BAND_FREQUENCY)}
        #define DISK_SPIN ${glslFloat(DISK_SPIN)}
        #define DISK_NORMAL ${glslVec3(disk.normal)}
        #define DISK_U ${glslVec3(disk.u)}
        #define DISK_W ${glslVec3(disk.w)}
        #define STEP_SCALE ${glslFloat(STEP_SCALE)}
        #define MAX_STEPS ${MAX_STEPS}
        #define LENS_SAMPLE_DISTANCE ${glslFloat(LENS_SAMPLE_DISTANCE)}

        uniform sampler2D tDiffuse;
        uniform vec2 resolution;
        uniform mat4 inverseProjection;
        uniform mat4 cameraWorld;
        uniform mat4 viewProjection;
        uniform vec3 cameraPos;
        uniform vec3 holeCenter;
        uniform float time;
        varying vec2 vUv;

        float hash(vec3 p) {
            p = fract(p * 0.3183099 + 0.1);
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }

        float noise(vec3 x) {
            vec3 i = floor(x);
            vec3 f = fract(x);
            f = f * f * (3.0 - 2.0 * f);
            return mix(
                mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
                    mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
                    mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
                f.z);
        }

        vec3 computeRayDirection(vec2 uv) {
            vec4 view = inverseProjection * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
            return normalize((cameraWorld * vec4(view.xyz / view.w, 0.0)).xyz);
        }

        // Distance between the hole and the unbent ray: cheap test for "needs tracing"
        float computeMissDistance(vec3 dir) {
            vec3 offset = cameraPos - holeCenter;
            return length(offset - dir * dot(offset, dir));
        }

        // Noise is sampled on a circle (cos, sin) so the pattern has no seam where the angle wraps
        vec4 computeDiskColor(vec3 hit) {
            float r = length(hit);
            if (r < DISK_INNER || r > DISK_OUTER) return vec4(0.0);

            float x = (r - DISK_INNER) / (DISK_OUTER - DISK_INNER);
            float angle = atan(dot(hit, DISK_W), dot(hit, DISK_U))
                - time * DISK_SPIN * pow(DISK_INNER / r, 1.5);
            float bands = noise(vec3(r * DISK_BAND_FREQUENCY, cos(angle) * 2.0, sin(angle) * 2.0));
            float edges = smoothstep(0.0, 0.04, x) * (1.0 - smoothstep(0.55, 1.0, x));

            vec3 color = mix(DISK_HOT, DISK_COOL, x) * DISK_BRIGHTNESS * (1.0 - 0.7 * x);
            return vec4(color * (0.5 + bands), DISK_OPACITY * edges * (0.4 + 0.6 * bands));
        }

        vec3 sampleScene(vec3 position, vec3 direction) {
            vec3 target = holeCenter + position + normalize(direction) * LENS_SAMPLE_DISTANCE;
            vec4 clip = viewProjection * vec4(target, 1.0);
            // Rays bent back past the camera would see what is behind it: only background
            if (clip.w <= 0.0) return texture2D(tDiffuse, vUv).rgb;
            return texture2D(tDiffuse, clip.xy / clip.w * 0.5 + 0.5).rgb;
        }

        // Null geodesic around a Schwarzschild hole in Cartesian form:
        // acceleration = -1.5 * RS * h^2 * p / r^5, with h the conserved angular momentum
        vec3 trace(vec3 dir) {
            vec3 p = cameraPos - holeCenter;
            float along = -dot(p, dir);
            float miss = length(p + dir * along);
            p += dir * (along - sqrt(max(LENS_RADIUS * LENS_RADIUS - miss * miss, 0.0)));

            vec3 v = dir;
            vec3 momentum = cross(p, v);
            float h2 = dot(momentum, momentum);
            vec3 color = vec3(0.0);
            float alpha = 0.0;

            for (int i = 0; i < MAX_STEPS; i++) {
                float r = length(p);
                float dt = STEP_SCALE * r;
                vec3 previous = p;
                v += -1.5 * RS * h2 * p / pow(r, 5.0) * dt;
                p += v * dt;

                float before = dot(previous, DISK_NORMAL);
                float after = dot(p, DISK_NORMAL);
                if (before * after < 0.0) {
                    vec4 disk = computeDiskColor(mix(previous, p, before / (before - after)));
                    color += (1.0 - alpha) * disk.rgb * disk.a;
                    alpha += (1.0 - alpha) * disk.a;
                }

                float reach = length(p);
                if (reach < RS) return color;
                if (reach > LENS_RADIUS && dot(p, v) > 0.0) {
                    return color + (1.0 - alpha) * sampleScene(p, v);
                }
            }
            return color;
        }

        // 2x2 supersampling: the hole is only a few dozen pixels wide and has hard edges
        void main() {
            if (computeMissDistance(computeRayDirection(vUv)) > LENS_RADIUS) {
                gl_FragColor = texture2D(tDiffuse, vUv);
                return;
            }
            vec2 pixel = 1.0 / resolution;
            vec3 sum = trace(computeRayDirection(vUv + pixel * vec2(-0.25, -0.25)))
                + trace(computeRayDirection(vUv + pixel * vec2(0.25, -0.25)))
                + trace(computeRayDirection(vUv + pixel * vec2(-0.25, 0.25)))
                + trace(computeRayDirection(vUv + pixel * vec2(0.25, 0.25)));
            gl_FragColor = vec4(sum * 0.25, 1.0);
        }
    `;
}

const LENS_VERTEX_SHADER = `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

function createLensPass(center) {
    return new THREE.ShaderPass({
        uniforms: {
            tDiffuse: { value: null },
            resolution: { value: new THREE.Vector2() },
            inverseProjection: { value: new THREE.Matrix4() },
            cameraWorld: { value: new THREE.Matrix4() },
            viewProjection: { value: new THREE.Matrix4() },
            cameraPos: { value: new THREE.Vector3() },
            holeCenter: { value: new THREE.Vector3(center.x, center.y, 0) },
            time: { value: 0 }
        },
        vertexShader: LENS_VERTEX_SHADER,
        fragmentShader: createLensShaderSource()
    });
}

function updateLensPass(pass, camera, renderer, elapsed) {
    const uniforms = pass.uniforms;
    camera.updateMatrixWorld();
    renderer.getDrawingBufferSize(uniforms.resolution.value);
    uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse);
    uniforms.cameraWorld.value.copy(camera.matrixWorld);
    uniforms.viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.cameraPos.value.setFromMatrixPosition(camera.matrixWorld);
    uniforms.time.value = elapsed;
}

// Splits the scene at the hole's depth: the part behind is rendered first and gets lensed,
// the part in front is drawn over the lensed image afterwards (overlay) and stays unbent.
class ClippedRenderPass extends THREE.Pass {
    constructor(scene, camera, plane, overlay) {
        super();
        this.scene = scene;
        this.camera = camera;
        this.plane = plane;
        this.overlay = overlay;
        this.needsSwap = false;
    }

    // Draws into readBuffer like RenderPass does, so the next pass reads this result
    render(renderer, _writeBuffer, readBuffer) {
        const autoClear = renderer.autoClear;
        const background = this.scene.background;
        renderer.autoClear = false;
        renderer.clippingPlanes = [this.plane];
        // An overlay keeps the lensed image underneath, so it must not paint the background
        if (this.overlay) this.scene.background = null;

        renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
        if (this.overlay) renderer.clearDepth();
        else renderer.clear();
        renderer.render(this.scene, this.camera);

        renderer.clippingPlanes = [];
        this.scene.background = background;
        renderer.autoClear = autoClear;
    }
}

// Three.js keeps the side of a clipping plane its normal points to
function computeDepthSplit(camera, center) {
    const hole = new THREE.Vector3(center.x, center.y, 0);
    const towardCamera = camera.position.clone().sub(hole).normalize();
    const front = new THREE.Plane().setFromNormalAndCoplanarPoint(towardCamera, hole);
    const back = front.clone().negate();
    return { front, back };
}
