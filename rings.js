const RING_WIDTH = 2;
const RING_SEGMENTS = 500;
const RING_WIDTH_SEGMENTS = 20;
const RING_OPACITY = 0.3;
const CAMERA_FOV = 75;
const CAMERA_DISTANCE = 30;
// Fog dims the far side of each ring so crossings read as one arc passing behind the other.
// The color matches the middle of the page's background gradient; the range spans the
// outer ring's nearest point (depth 10) to just past its farthest (depth 50).
const FOG_COLOR = 0x16001e;
const FOG_NEAR = 10;
const FOG_FAR = 65;
const PINK = 0xff006e;
const CYAN = 0x00f0ff;
const RING_CENTER = { x: 5, y: -2 };
// The animation loop pauses in hidden tabs; without a cap the rings would jump on return
const MAX_FRAME_SECONDS = 0.1;
// Speeds are in radians per second so they do not depend on the display's refresh rate.
// The outer ring tumbles freely; the inner ring is mounted inside it like a gimbal and only
// swings around one of the outer ring's diameters, so it always reads as nested.
const OUTER_RING = { radius: 20, colors: [PINK, CYAN], spin: { x: 0.018, y: 0.03, z: 0.012 } };
const INNER_RING = { radius: 15, colors: [CYAN, PINK], swing: 0.1 };

// Cosine blend between the two colors keeps the gradient seamless where the angle wraps
function applyAngularColors(geometry, [colorA, colorB]) {
    const positions = geometry.attributes.position;
    const colors = new Float32Array(positions.count * 3);
    const from = new THREE.Color(colorA);
    const to = new THREE.Color(colorB);
    const blended = new THREE.Color();

    for (let i = 0; i < positions.count; i++) {
        // CylinderGeometry is built around the Y axis, so the angle lives in the XZ plane
        const angle = Math.atan2(positions.getZ(i), positions.getX(i));
        const t = (1 - Math.cos(angle)) / 2;
        blended.copy(from).lerp(to, t);
        blended.toArray(colors, i * 3);
    }

    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function createRing({ radius, colors }) {
    const geometry = new THREE.CylinderGeometry(
        radius, radius, RING_WIDTH, RING_SEGMENTS, RING_WIDTH_SEGMENTS, true
    );
    applyAngularColors(geometry, colors);
    const material = new THREE.MeshBasicMaterial({
        vertexColors: true,
        wireframe: true,
        transparent: true,
        opacity: RING_OPACITY,
        side: THREE.DoubleSide
    });

    const edges = new THREE.EdgesGeometry(geometry);
    applyAngularColors(edges, colors);
    const edgeMaterial = new THREE.LineBasicMaterial({ vertexColors: true });

    const group = new THREE.Group();
    group.add(new THREE.Mesh(geometry, material));
    group.add(new THREE.LineSegments(edges, edgeMaterial));
    return group;
}

// The inner ring swings around the local X axis, so its points on that axis never move
// relative to the outer ring: that is where the axles join the two. Each end takes the
// ring colors found at that angle (colors[0] at +X, colors[1] at -X).
function createAxles(inner, outer) {
    const positions = [
        inner.radius, 0, 0, outer.radius, 0, 0,
        -inner.radius, 0, 0, -outer.radius, 0, 0
    ];
    const ends = [inner.colors[0], outer.colors[0], inner.colors[1], outer.colors[1]];
    const colors = ends.flatMap(hex => new THREE.Color(hex).toArray());

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true }));
}

function createGimbal(outer, inner, center) {
    const outerGroup = createRing(outer);
    const innerGroup = createRing(inner);
    outerGroup.add(innerGroup);
    outerGroup.add(createAxles(inner, outer));

    outerGroup.position.set(center.x, center.y, 0);
    outerGroup.rotation.set(randomAngle(), randomAngle(), randomAngle());
    innerGroup.rotation.x = randomAngle();
    return { outerGroup, innerGroup };
}

function randomAngle() {
    return Math.random() * Math.PI * 2;
}

function createCamera() {
    const camera = new THREE.PerspectiveCamera(
        CAMERA_FOV, window.innerWidth / window.innerHeight, 0.1, 1000
    );
    camera.position.z = CAMERA_DISTANCE;
    return camera;
}

function createRenderer(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    return renderer;
}

function updateGimbal({ outerGroup, innerGroup }, outer, inner, seconds) {
    outerGroup.rotation.x += outer.spin.x * seconds;
    outerGroup.rotation.y += outer.spin.y * seconds;
    outerGroup.rotation.z += outer.spin.z * seconds;
    innerGroup.rotation.x += inner.swing * seconds;
}

function startRingScene(canvas, outer, inner, center) {
    if (!canvas) throw new Error('startRingScene: canvas element not found');

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(FOG_COLOR, FOG_NEAR, FOG_FAR);
    const camera = createCamera();
    const renderer = createRenderer(canvas);
    const gimbal = createGimbal(outer, inner, center);
    scene.add(gimbal.outerGroup);

    const clock = new THREE.Clock();
    renderer.setAnimationLoop(() => {
        const seconds = Math.min(clock.getDelta(), MAX_FRAME_SECONDS);
        updateGimbal(gimbal, outer, inner, seconds);
        renderer.render(scene, camera);
    });

    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    });
}

startRingScene(document.getElementById('bg-canvas'), OUTER_RING, INNER_RING, RING_CENTER);
