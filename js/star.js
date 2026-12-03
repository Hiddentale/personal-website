import * as THREE from '../vendor/three/build/three.module.js';

// Upper left of the rings and roughly level with them, so each ring is lit on one side and
// dark on the other rather than lit from the front (flat) or from behind (silhouettes).
// Kept fully behind the black hole's depth: the scene is split there, and an additive glow
// sitting exactly on the split would be drawn by both halves at double brightness.
const STAR_POSITION = { x: -30, y: 14, z: -5 };
const STAR_COLOR = 0xfff1dc;
const STAR_INTENSITY = 1.8;
// Light fades to nothing at this distance, so near ring segments are visibly brighter than far ones
const STAR_REACH = 120;
const STAR_DECAY = 1;
export const STAR_RADIUS = 1.2;
const STAR_SEGMENTS = 32;
const GLOW_SIZE = 14;
const GLOW_TEXTURE_SIZE = 128;
// The glow is a bright core that drops off sharply into a faint, wide halo
const GLOW_HALO_START = 0.2;
const GLOW_HALO_ALPHA = 0.35;
const SHADOW_MAP_SIZE = 1024;
const SHADOW_NEAR = 1;
const SHADOW_FAR = 100;
// Pushes shadow depth comparisons slightly back to stop bands shadowing themselves in stripes
const SHADOW_BIAS = -0.002;

function createStarLight() {
    const light = new THREE.PointLight(STAR_COLOR, STAR_INTENSITY, STAR_REACH, STAR_DECAY);
    light.castShadow = true;
    light.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    light.shadow.camera.near = SHADOW_NEAR;
    light.shadow.camera.far = SHADOW_FAR;
    light.shadow.bias = SHADOW_BIAS;
    return light;
}

// The star is a light source, so fog must not dim it
function createStarBody() {
    const geometry = new THREE.SphereGeometry(STAR_RADIUS, STAR_SEGMENTS, STAR_SEGMENTS);
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: STAR_COLOR, fog: false }));
}

function createGlowTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = GLOW_TEXTURE_SIZE;
    canvas.height = GLOW_TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');
    const center = GLOW_TEXTURE_SIZE / 2;
    const gradient = ctx.createRadialGradient(center, center, 0, center, center, center);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
    gradient.addColorStop(GLOW_HALO_START, `rgba(255, 255, 255, ${GLOW_HALO_ALPHA})`);
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, GLOW_TEXTURE_SIZE, GLOW_TEXTURE_SIZE);
    return new THREE.CanvasTexture(canvas);
}

function createGlow() {
    const material = new THREE.SpriteMaterial({
        map: createGlowTexture(),
        color: STAR_COLOR,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false
    });
    const glow = new THREE.Sprite(material);
    glow.scale.set(GLOW_SIZE, GLOW_SIZE, 1);
    return glow;
}

export function createStar() {
    const star = new THREE.Group();
    star.add(createStarLight());
    star.add(createStarBody());
    star.add(createGlow());
    star.position.set(STAR_POSITION.x, STAR_POSITION.y, STAR_POSITION.z);
    return star;
}
