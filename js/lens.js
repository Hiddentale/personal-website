import * as THREE from '../vendor/three/build/three.module.js';
import { ShaderPass } from '../vendor/three/examples/jsm/postprocessing/ShaderPass.js';

// Schwarzschild radius: the event horizon. The black shadow appears about 2.6x larger because
// light passing within the photon sphere (1.5x) spirals in.
const HOLE_RS = 0.2;
// Inside this sphere rays are traced step by step. Outside it bending is weak and follows
// the closed-form weak-field angle 2 * RS / b, so it is applied in one go. At 20x the horizon
// the weak-field formula is accurate to a few percent, so tracing further out gains nothing.
const LENS_RADIUS = 20 * HOLE_RS;
// Step length as a fraction of the distance to the hole: fine steps where bending is strong
const STEP_SCALE = 0.04;
const MAX_STEPS = 400;
// A lensed ray shows whatever surface it reaches, but that surface's depth is only known after
// looking it up; the guess starts here and is refined from the depth buffer.
const INITIAL_SAMPLE_DEPTH = 8;
const DEPTH_REFINEMENTS = 2;
// Background pixels have no surface; anything this far behind the hole acts as infinitely far
const MAX_SAMPLE_DEPTH = 200;
// Rays bent sideways barely advance in depth; this caps how far one is followed to reach a depth
const MIN_FORWARD = 0.2;

function glslFloat(x) {
    return Number(x).toFixed(5);
}

const LENS_VERTEX_SHADER = `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
`;

const LENS_FRAGMENT_SHADER = `
    #include <packing>
    #define RS ${glslFloat(HOLE_RS)}
    #define LENS_RADIUS ${glslFloat(LENS_RADIUS)}
    #define STEP_SCALE ${glslFloat(STEP_SCALE)}
    #define MAX_STEPS ${MAX_STEPS}
    #define INITIAL_SAMPLE_DEPTH ${glslFloat(INITIAL_SAMPLE_DEPTH)}
    #define DEPTH_REFINEMENTS ${DEPTH_REFINEMENTS}
    #define MAX_SAMPLE_DEPTH ${glslFloat(MAX_SAMPLE_DEPTH)}
    #define MIN_FORWARD ${glslFloat(MIN_FORWARD)}

    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float cameraNear;
    uniform float cameraFar;
    uniform vec2 resolution;
    uniform mat4 inverseProjection;
    uniform mat4 cameraWorld;
    uniform mat4 viewProjection;
    uniform vec3 cameraPos;
    uniform vec3 holeCenter;
    varying vec2 vUv;

    // All positions below are relative to the hole

    vec3 computeRayDirection(vec2 uv) {
        vec4 view = inverseProjection * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
        return normalize((cameraWorld * vec4(view.xyz / view.w, 0.0)).xyz);
    }

    vec3 computeForward() {
        return normalize(holeCenter - cameraPos);
    }

    // Distance between the hole and the unbent ray
    float computeMissDistance(vec3 dir) {
        vec3 offset = cameraPos - holeCenter;
        return length(offset - dir * dot(offset, dir));
    }

    vec3 bendTowardHole(vec3 dir, vec3 origin, float angle) {
        vec3 offAxis = origin - dir * dot(origin, dir);
        float len = length(offAxis);
        if (len < 1e-5) return dir;
        return normalize(dir * cos(angle) - offAxis / len * sin(angle));
    }

    // Weak-field deflection a ray picks up outside the traced sphere. A straight line spends
    // the fraction sqrt(R^2 - b^2) / R of its total deflection inside, so this is the rest.
    // At b = R it equals the full 2 * RS / b used for untraced rays: no seam at the sphere.
    float computeOutsideDeflection(float miss) {
        float inside = sqrt(max(LENS_RADIUS * LENS_RADIUS - miss * miss, 0.0)) / LENS_RADIUS;
        return 2.0 * RS / max(miss, 1e-4) * (1.0 - inside);
    }

    // Depth of the surface seen at uv, measured behind the plane through the hole
    float computeDepthBehindHole(vec2 uv) {
        float viewZ = perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cameraNear, cameraFar);
        return clamp(-viewZ - length(holeCenter - cameraPos), 0.0, MAX_SAMPLE_DEPTH);
    }

    // Screen position (xy) and clip w of the point on the ray at the given depth behind the hole
    vec3 projectAtDepth(vec3 origin, vec3 dir, float depth) {
        vec3 forward = computeForward();
        float advance = max(depth - dot(origin, forward), 0.0) / max(dot(dir, forward), MIN_FORWARD);
        vec4 clip = viewProjection * vec4(holeCenter + origin + dir * advance, 1.0);
        return vec3(clip.xy / clip.w * 0.5 + 0.5, clip.w);
    }

    // An unbent ray from the hole's plane lands on its own pixel at every depth, and a
    // surface at the hole's depth is not displaced at all, so lensing has no seams.
    vec3 sampleScene(vec3 origin, vec3 dir) {
        float depth = INITIAL_SAMPLE_DEPTH;
        for (int i = 0; i < DEPTH_REFINEMENTS; i++) {
            vec3 guess = projectAtDepth(origin, dir, depth);
            // Rays bent back past the camera would see what is behind it: only background
            if (guess.z <= 0.0) return texture2D(tDiffuse, vUv).rgb;
            depth = computeDepthBehindHole(guess.xy);
        }
        vec3 screen = projectAtDepth(origin, dir, depth);
        if (screen.z <= 0.0) return texture2D(tDiffuse, vUv).rgb;
        return texture2D(tDiffuse, screen.xy).rgb;
    }

    // Thin-lens approximation: the whole bend happens where the ray crosses the hole's plane
    vec3 shadeDistant(vec3 dir) {
        vec3 camera = cameraPos - holeCenter;
        vec3 forward = computeForward();
        vec3 pivot = camera - dir * dot(camera, forward) / dot(dir, forward);
        float angle = 2.0 * RS / computeMissDistance(dir);
        return sampleScene(pivot, bendTowardHole(dir, pivot, angle));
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

        for (int i = 0; i < MAX_STEPS; i++) {
            float r = length(p);
            v += -1.5 * RS * h2 * p / pow(r, 5.0) * STEP_SCALE * r;
            p += v * STEP_SCALE * r;

            float reach = length(p);
            if (reach < RS) return vec3(0.0);
            if (reach > LENS_RADIUS && dot(p, v) > 0.0) {
                vec3 exit = normalize(v);
                return sampleScene(p, bendTowardHole(exit, p, computeOutsideDeflection(miss)));
            }
        }
        return vec3(0.0);
    }

    // 2x2 supersampling near the hole: its shadow is only a few dozen pixels wide with a hard edge
    void main() {
        vec3 dir = computeRayDirection(vUv);
        if (computeMissDistance(dir) > LENS_RADIUS) {
            gl_FragColor = vec4(shadeDistant(dir), 1.0);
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

// holeCenter shares the caller's vector, so moving the center moves the lens with it
export function createLensPass(center, depthTexture) {
    return new ShaderPass({
        uniforms: {
            tDiffuse: { value: null },
            tDepth: { value: depthTexture },
            cameraNear: { value: 0 },
            cameraFar: { value: 0 },
            resolution: { value: new THREE.Vector2() },
            inverseProjection: { value: new THREE.Matrix4() },
            cameraWorld: { value: new THREE.Matrix4() },
            viewProjection: { value: new THREE.Matrix4() },
            cameraPos: { value: new THREE.Vector3() },
            holeCenter: { value: center }
        },
        vertexShader: LENS_VERTEX_SHADER,
        fragmentShader: LENS_FRAGMENT_SHADER
    });
}

// Expects the camera's world matrix to be current
export function updateLensPass(pass, camera, renderer) {
    const uniforms = pass.uniforms;
    renderer.getDrawingBufferSize(uniforms.resolution.value);
    uniforms.cameraNear.value = camera.near;
    uniforms.cameraFar.value = camera.far;
    uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse);
    uniforms.cameraWorld.value.copy(camera.matrixWorld);
    uniforms.viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.cameraPos.value.setFromMatrixPosition(camera.matrixWorld);
}
