import * as THREE from '../vendor/three/build/three.module.js';

// Band width scales with radius so the small inner rings do not look like tubes
const RING_WIDTH_PER_RADIUS = 0.1;
const RING_SEGMENTS = 500;
// The wireframe needs rows across the band to show its mesh; the lit band does not, since
// lighting only varies around the ring. One row keeps the shadow passes cheap.
const WIREFRAME_ROWS = 20;
const BAND_ROWS = 1;
const WIREFRAME_OPACITY = 0.3;
const BAND_ROUGHNESS = 0.45;
const BAND_METALNESS = 0.3;
const PINK = 0xff006e;
const CYAN = 0x00f0ff;

// Speeds are in radians per second so they do not depend on the display's refresh rate.
// The outer ring tumbles freely. Every nested ring hangs inside the ring before it like a
// gimbal and only swings around one diameter of its parent, so the chain always reads as nested.
export const OUTER_RING = { radius: 15, colors: [PINK, CYAN], spin: { x: 0.018, y: 0.03, z: 0.012 } };
export const NESTED_RINGS = [
    { radius: 12, colors: [CYAN, PINK], swing: 0.1 },
    { radius: 9, colors: [PINK, CYAN], swing: -0.14 },
    { radius: 6, colors: [CYAN, PINK], swing: 0.18 },
    { radius: 3, colors: [PINK, CYAN], swing: -0.22 }
];

// A ring lies in its local XZ plane, so any axis in that plane is a diameter it can pivot on.
// Alternating keeps each ring's pivots at right angles to its parent's, as in a real gimbal.
const PIVOT_AXES = ['x', 'z'];
const AXIS_DIRECTIONS = {
    x: new THREE.Vector3(1, 0, 0),
    z: new THREE.Vector3(0, 0, 1)
};

// Cosine blend between the two colors keeps the gradient seamless where the angle wraps.
// CylinderGeometry is built around the Y axis, so the angle lives in the XZ plane.
function computeRingColor([colorA, colorB], x, z) {
    const t = (1 - Math.cos(Math.atan2(z, x))) / 2;
    return new THREE.Color(colorA).lerp(new THREE.Color(colorB), t);
}

function applyAngularColors(geometry, colors) {
    const positions = geometry.attributes.position;
    const rgb = new Float32Array(positions.count * 3);
    for (let i = 0; i < positions.count; i++) {
        computeRingColor(colors, positions.getX(i), positions.getZ(i)).toArray(rgb, i * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
}

function createColoredCylinder({ radius, colors }, rows) {
    const width = radius * RING_WIDTH_PER_RADIUS;
    const geometry = new THREE.CylinderGeometry(radius, radius, width, RING_SEGMENTS, rows, true);
    applyAngularColors(geometry, colors);
    return geometry;
}

// The lit, shadow-casting surface. Polygon offset pushes it slightly back in depth so the
// wireframe drawn exactly on top of it does not flicker against it.
function createBand(config) {
    const geometry = createColoredCylinder(config, BAND_ROWS);
    const material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: BAND_ROUGHNESS,
        metalness: BAND_METALNESS,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1
    });
    const band = new THREE.Mesh(geometry, material);
    band.castShadow = true;
    band.receiveShadow = true;
    return band;
}

function createWireframe(config) {
    const material = new THREE.MeshBasicMaterial({
        vertexColors: true,
        wireframe: true,
        transparent: true,
        opacity: WIREFRAME_OPACITY,
        side: THREE.DoubleSide
    });
    return new THREE.Mesh(createColoredCylinder(config, WIREFRAME_ROWS), material);
}

// Same angle convention as CylinderGeometry, so the rims sit exactly on the band's corners
function computeRimPoint(radius, index, y) {
    const angle = (index / RING_SEGMENTS) * Math.PI * 2;
    return new THREE.Vector3(radius * Math.sin(angle), y, radius * Math.cos(angle));
}

function createRims({ radius, colors }) {
    const halfWidth = (radius * RING_WIDTH_PER_RADIUS) / 2;
    const points = [];
    for (const y of [-halfWidth, halfWidth]) {
        for (let i = 0; i < RING_SEGMENTS; i++) {
            points.push(computeRimPoint(radius, i, y), computeRimPoint(radius, i + 1, y));
        }
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    applyAngularColors(geometry, colors);
    return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true }));
}

function createRing(config) {
    const group = new THREE.Group();
    group.add(createBand(config));
    group.add(createWireframe(config));
    group.add(createRims(config));
    return group;
}

// A ring's points on its pivot axis never move relative to its parent: that is where the
// axles join the two. Each end takes the color its ring has at that point.
function createAxles(inner, outer, axis) {
    const direction = AXIS_DIRECTIONS[axis];
    const ends = [
        { ring: inner, point: direction.clone().multiplyScalar(inner.radius) },
        { ring: outer, point: direction.clone().multiplyScalar(outer.radius) },
        { ring: inner, point: direction.clone().multiplyScalar(-inner.radius) },
        { ring: outer, point: direction.clone().multiplyScalar(-outer.radius) }
    ];
    const rgb = ends.flatMap(({ ring, point }) =>
        computeRingColor(ring.colors, point.x, point.z).toArray()
    );

    const geometry = new THREE.BufferGeometry().setFromPoints(ends.map(end => end.point));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true }));
}

function validateNesting(outer, nested) {
    const chain = [outer, ...nested];
    nested.forEach((config, depth) => {
        const parentRadius = chain[depth].radius;
        if (config.radius >= parentRadius) {
            throw new Error(`Nested ring ${depth + 1} (radius ${config.radius}) must be smaller than its parent (radius ${parentRadius})`);
        }
    });
}

function randomAngle() {
    return Math.random() * Math.PI * 2;
}

export function createGimbal(outer, nested, center) {
    validateNesting(outer, nested);
    const root = createRing(outer);
    root.position.copy(center);
    root.rotation.set(randomAngle(), randomAngle(), randomAngle());

    const chain = [outer, ...nested];
    const groups = [root];
    const swingers = nested.map((config, depth) => {
        const axis = PIVOT_AXES[depth % PIVOT_AXES.length];
        const group = createRing(config);
        group.rotation[axis] = randomAngle();
        groups[depth].add(group);
        groups[depth].add(createAxles(config, chain[depth], axis));
        groups.push(group);
        return { group, axis, swing: config.swing };
    });
    return { root, swingers };
}

export function updateGimbal({ root, swingers }, spin, seconds) {
    root.rotation.x += spin.x * seconds;
    root.rotation.y += spin.y * seconds;
    root.rotation.z += spin.z * seconds;
    swingers.forEach(({ group, axis, swing }) => {
        group.rotation[axis] += swing * seconds;
    });
}
