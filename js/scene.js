import * as THREE from '../vendor/three/build/three.module.js';
import { EffectComposer } from '../vendor/three/examples/jsm/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from '../vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OUTER_RING, NESTED_RINGS, createGimbal, updateGimbal } from './rings.js';
import { STAR_RADIUS, createStar } from './star.js';
import { addBlackHolePasses, updateBlackHole, computeDepthBehindHole } from './blackhole.js';

const CAMERA_FOV = 75;
const CAMERA_DISTANCE = 30;
const RING_CENTER = new THREE.Vector3(0, 0, 0);
// High-density phone screens would otherwise render up to 9x the pixels for no visible gain
const MAX_PIXEL_RATIO = 2;
// The animation loop pauses in hidden tabs; without a cap the rings would jump on return
const MAX_FRAME_SECONDS = 0.1;
// Keeps the side of each ring facing away from the star faintly visible instead of black
const AMBIENT_INTENSITY = 0.12;

// Bloom only picks up pixels brighter than the threshold: the star and the neon rims
const BLOOM_STRENGTH = 0.9;
const BLOOM_RADIUS = 0.4;
const BLOOM_THRESHOLD = 0.3;

// Bloom makes the canvas opaque, so the page's CSS gradient is redrawn here as the scene
// background. The colors come from styles.css; the offsets match its gradient stops.
const BACKGROUND_STOPS = [[0, '--bg-primary'], [0.5, '--bg-secondary'], [1, '--bg-tertiary']];
const BACKGROUND_TEXTURE_HEIGHT = 256;

// Fog dims the far side of each ring so crossings read as one arc passing behind the other.
// The color matches the middle of the background gradient. Fog starts at the outer ring's
// nearest point and is full one radius past its farthest, so the back stays faintly visible
// at any ring size or camera distance.
const FOG_COLOR_VARIABLE = '--bg-secondary';
const FOG_NEAR = CAMERA_DISTANCE - OUTER_RING.radius;
const FOG_FAR = CAMERA_DISTANCE + 2 * OUTER_RING.radius;

function getCssColor(variable) {
    const value = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
    if (!value) throw new Error(`CSS variable ${variable} is not defined`);
    return value;
}

function createCamera() {
    const camera = new THREE.PerspectiveCamera(
        CAMERA_FOV, window.innerWidth / window.innerHeight, 0.1, 1000
    );
    camera.position.z = CAMERA_DISTANCE;
    return camera;
}

function createRenderer(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    return renderer;
}

function createBackground() {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = BACKGROUND_TEXTURE_HEIGHT;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, BACKGROUND_TEXTURE_HEIGHT);
    BACKGROUND_STOPS.forEach(([offset, variable]) => gradient.addColorStop(offset, getCssColor(variable)));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1, BACKGROUND_TEXTURE_HEIGHT);
    return new THREE.CanvasTexture(canvas);
}

function createScene(gimbal, star) {
    const scene = new THREE.Scene();
    scene.background = createBackground();
    scene.fog = new THREE.Fog(getCssColor(FOG_COLOR_VARIABLE), FOG_NEAR, FOG_FAR);
    scene.add(new THREE.AmbientLight(0xffffff, AMBIENT_INTENSITY));
    scene.add(star);
    scene.add(gimbal.root);
    return scene;
}

// Post-processing renders into offscreen targets, which skip the browser's antialiasing;
// a multisampled target keeps the thin wireframe lines smooth.
function createComposer(renderer, scene, camera) {
    const target = new THREE.WebGLMultisampleRenderTarget(
        window.innerWidth, window.innerHeight, { format: THREE.RGBAFormat }
    );
    const composer = new EffectComposer(renderer, target);
    composer.setPixelRatio(renderer.getPixelRatio());

    const blackHole = addBlackHolePasses(composer, scene, camera, RING_CENTER);
    composer.addPass(new UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD
    ));
    return { composer, blackHole };
}

// The star's additive glow must not straddle the black hole's depth split: both halves
// would draw it, at double brightness
function validateStarDepth(star, blackHole) {
    const depth = computeDepthBehindHole(blackHole, star.position);
    if (depth <= STAR_RADIUS) {
        throw new Error(`Star must lie fully behind the black hole (depth ${depth}, radius ${STAR_RADIUS})`);
    }
}

function updateSize(camera, renderer, composer) {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
}

// onFirstFrame runs once the first frame is on screen. The first render compiles every
// shader and can take a second; the frame after it is when that render has been presented.
function startScene(canvas, onFirstFrame) {
    if (!canvas) throw new Error('startScene: canvas element not found');

    const gimbal = createGimbal(OUTER_RING, NESTED_RINGS, RING_CENTER);
    const star = createStar();
    const scene = createScene(gimbal, star);
    const camera = createCamera();
    const renderer = createRenderer(canvas);
    const { composer, blackHole } = createComposer(renderer, scene, camera);
    validateStarDepth(star, blackHole);

    const clock = new THREE.Clock();
    let framesRendered = 0;
    renderer.setAnimationLoop(() => {
        if (framesRendered === 1) onFirstFrame();
        framesRendered++;
        const seconds = Math.min(clock.getDelta(), MAX_FRAME_SECONDS);
        updateGimbal(gimbal, OUTER_RING.spin, seconds);
        updateBlackHole(blackHole, camera, renderer);
        // The scene is rendered several times per frame (split around the black hole);
        // the shadow map only needs computing once
        renderer.shadowMap.needsUpdate = true;
        composer.render();
    });

    window.addEventListener('resize', () => updateSize(camera, renderer, composer));
}

// The canvas starts blurred (styles.css) and comes into focus once there is something to show
const canvas = document.getElementById('bg-canvas');
startScene(canvas, () => canvas.classList.add('in-focus'));
