import * as THREE from '../vendor/three/build/three.module.js';
import { ShaderPass } from '../vendor/three/examples/jsm/postprocessing/ShaderPass.js';

const HOLE_RS = 0.2;
const LENS_RADIUS = 20 * HOLE_RS;
const STEP_SCALE = 0.04;
const MAX_STEPS = 400;
const INITIAL_SAMPLE_DEPTH = 8;
const DEPTH_REFINEMENTS = 2;
const MAX_SAMPLE_DEPTH = 200;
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
    vec3 sampleTexture(sampler2D map, vec2 uv) {
        return texture2DLodEXT(map, uv, 0.0).rgb;
    }

    // All positions below are relative to the hole

    vec3 computeRayDirection(vec2 uv) {
        vec4 view = inverseProjection * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
        return normalize((cameraWorld * vec4(view.xyz / view.w, 0.0)).xyz);
    }

    vec3 computeForward() {
        return normalize(holeCenter - cameraPos);
    }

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

    float computeOutsideDeflection(float miss) {
        float inside = sqrt(max(LENS_RADIUS * LENS_RADIUS - miss * miss, 0.0)) / LENS_RADIUS;
        return 2.0 * RS / max(miss, 1e-4) * (1.0 - inside);
    }

    float computeDepthBehindHole(vec2 uv) {
        float viewZ = perspectiveDepthToViewZ(sampleTexture(tDepth, uv).x, cameraNear, cameraFar);
        return clamp(-viewZ - length(holeCenter - cameraPos), 0.0, MAX_SAMPLE_DEPTH);
    }

    vec3 projectAtDepth(vec3 origin, vec3 dir, float depth) {
        vec3 forward = computeForward();
        float advance = max(depth - dot(origin, forward), 0.0) / max(dot(dir, forward), MIN_FORWARD);
        vec4 clip = viewProjection * vec4(holeCenter + origin + dir * advance, 1.0);
        return vec3(clip.xy / clip.w * 0.5 + 0.5, clip.w);
    }

    vec3 sampleScene(vec3 origin, vec3 dir) {
        float depth = INITIAL_SAMPLE_DEPTH;
        for (int i = 0; i < DEPTH_REFINEMENTS; i++) {
            vec3 guess = projectAtDepth(origin, dir, depth);
            if (guess.z <= 0.0) return sampleTexture(tDiffuse, vUv);
            depth = computeDepthBehindHole(guess.xy);
        }
        vec3 screen = projectAtDepth(origin, dir, depth);
        if (screen.z <= 0.0) return sampleTexture(tDiffuse, vUv);
        return sampleTexture(tDiffuse, screen.xy);
    }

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

    void main() {
        vec3 dir = computeRayDirection(vUv);
        if (computeMissDistance(dir) > LENS_RADIUS) {
            gl_FragColor = vec4(shadeDistant(dir), 1.0);
            return;
        }
        vec2 pixel = 1.0 / resolution;
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 4; i++) {
            // (-0.25, -0.25), (0.25, -0.25), (-0.25, 0.25), (0.25, 0.25)
            vec2 offset = vec2(float(i - (i / 2) * 2), float(i / 2)) * 0.5 - 0.25;
            sum += trace(computeRayDirection(vUv + pixel * offset));
        }
        gl_FragColor = vec4(sum * 0.25, 1.0);
    }
`;

export function createLensPass(center, depthTexture) {
    const pass = new ShaderPass({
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
    pass.material.extensions.shaderTextureLOD = true;
    return pass;
}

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
