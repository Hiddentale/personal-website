const CAMERA_FOV = 75;
const CAMERA_DISTANCE = 30;
const RING_CENTER = { x: 0, y: 0 };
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
// background. Keep these stops in sync with the body background in styles.css.
const BACKGROUND_STOPS = [[0, '#1a0a2e'], [0.5, '#16001e'], [1, '#0f0618']];
const BACKGROUND_TEXTURE_HEIGHT = 256;

// Fog dims the far side of each ring so crossings read as one arc passing behind the other.
// The color matches the middle of the background gradient. Fog starts at the outer ring's
// nearest point and is full one radius past its farthest, so the back stays faintly visible
// at any ring size or camera distance.
const FOG_COLOR = 0x16001e;
const FOG_NEAR = CAMERA_DISTANCE - OUTER_RING.radius;
const FOG_FAR = CAMERA_DISTANCE + 2 * OUTER_RING.radius;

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
    BACKGROUND_STOPS.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1, BACKGROUND_TEXTURE_HEIGHT);
    return new THREE.CanvasTexture(canvas);
}

function createScene(gimbal) {
    const scene = new THREE.Scene();
    scene.background = createBackground();
    scene.fog = new THREE.Fog(FOG_COLOR, FOG_NEAR, FOG_FAR);
    scene.add(new THREE.AmbientLight(0xffffff, AMBIENT_INTENSITY));
    scene.add(createStar());
    scene.add(gimbal.root);
    return scene;
}

// Post-processing renders into offscreen targets, which skip the browser's antialiasing;
// a multisampled target keeps the thin wireframe lines smooth.
// The scene is drawn in two halves around the black hole so only what is behind it is lensed.
function createComposer(renderer, scene, camera) {
    const target = new THREE.WebGLMultisampleRenderTarget(
        window.innerWidth, window.innerHeight, { format: THREE.RGBAFormat }
    );
    const composer = new THREE.EffectComposer(renderer, target);
    composer.setPixelRatio(renderer.getPixelRatio());

    const split = computeDepthSplit(camera, RING_CENTER);
    const lensPass = createLensPass(RING_CENTER);
    composer.addPass(new ClippedRenderPass(scene, camera, split.back, false));
    composer.addPass(lensPass);
    composer.addPass(new ClippedRenderPass(scene, camera, split.front, true));
    composer.addPass(new THREE.UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight),
        BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD
    ));
    return { composer, lensPass };
}

function updateSize(camera, renderer, composer) {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
}

function startScene(canvas) {
    if (!canvas) throw new Error('startScene: canvas element not found');

    const gimbal = createGimbal(OUTER_RING, NESTED_RINGS, RING_CENTER);
    const scene = createScene(gimbal);
    const camera = createCamera();
    const renderer = createRenderer(canvas);
    const { composer, lensPass } = createComposer(renderer, scene, camera);

    const clock = new THREE.Clock();
    renderer.setAnimationLoop(() => {
        const seconds = Math.min(clock.getDelta(), MAX_FRAME_SECONDS);
        updateGimbal(gimbal, OUTER_RING.spin, seconds);
        updateLensPass(lensPass, camera, renderer, clock.elapsedTime);
        // The scene is rendered twice per frame (behind and in front of the hole);
        // the shadow map only needs computing once
        renderer.shadowMap.needsUpdate = true;
        composer.render();
    });

    window.addEventListener('resize', () => updateSize(camera, renderer, composer));
}

startScene(document.getElementById('bg-canvas'));
