const RING_RADIUS = 20;
const RING_WIDTH = 2;
const RING_SEGMENTS = 500;
const RING_WIDTH_SEGMENTS = 20;
const RING_COLOR_A = 0xff006e;
const RING_COLOR_B = 0x00f0ff;
const LAYOUT_PADDING = 30;

// ===== RING BACKGROUND =====
const bgCanvas = document.getElementById('bg-canvas');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
const renderer = new THREE.WebGLRenderer({
    canvas: bgCanvas,
    alpha: true,
    antialias: true
});

renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);
camera.position.z = 30;

// Cosine blend between the two colors keeps the gradient seamless where the angle wraps
function applyAngularColors(geometry) {
    const positions = geometry.attributes.position;
    const colors = new Float32Array(positions.count * 3);
    const from = new THREE.Color(RING_COLOR_A);
    const to = new THREE.Color(RING_COLOR_B);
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

const geometry = new THREE.CylinderGeometry(
    RING_RADIUS, RING_RADIUS, RING_WIDTH, RING_SEGMENTS, RING_WIDTH_SEGMENTS, true
);
applyAngularColors(geometry);

const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    wireframe: true,
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide
});
const ring = new THREE.Mesh(geometry, material);

const edges = new THREE.EdgesGeometry(geometry);
applyAngularColors(edges);
const edgeMaterial = new THREE.LineBasicMaterial({ vertexColors: true });
const edgeLines = new THREE.LineSegments(edges, edgeMaterial);

// Group them together
const ringGroup = new THREE.Group();
ringGroup.add(ring);
ringGroup.add(edgeLines);
scene.add(ringGroup);

ringGroup.position.x = 5;
ringGroup.position.y = -2;

ringGroup.rotation.x = Math.random() * Math.PI * 2;
ringGroup.rotation.y = Math.random() * Math.PI * 2;
ringGroup.rotation.z = Math.random() * Math.PI * 2;

function animateRing() {
    requestAnimationFrame(animateRing);
    ringGroup.rotation.x += 0.0003;
    ringGroup.rotation.y += 0.0005;
    ringGroup.rotation.z += 0.0002;
    renderer.render(scene, camera);
}
animateRing();

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

class GraphSparks {
    constructor(containerSelector) {
        this.container = document.querySelector(containerSelector);
        this.canvas = document.getElementById('graph-canvas');
        this.ctx = this.canvas.getContext('2d');

        this.nodes = Array.from(this.container.querySelectorAll('.cta-button'));
        this.nodePositions = [];
        this.edges = [];
        this.sparks = [];
        this.buttonBounds = [];

        this.init();
    }

    init() {
        this.positionNodesRandomly();
        this.layout();
        this.animate();
        this.spawnSparks();

        // Button sizes change once the web font loads; re-layout so edges stay aligned
        if (document.fonts) document.fonts.ready.then(() => this.layout());

        let resizeTimer;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => this.layout(), 50);
        });
    }

    // Place buttons from their stored relative (0-1) centers, clamped inside the container,
    // and derive graph geometry from the same numbers so lines always match the buttons.
    layout() {
        const W = this.container.offsetWidth;
        const H = this.container.offsetHeight;
        const padding = LAYOUT_PADDING;

        this.canvas.width = W;
        this.canvas.height = H;

        this.nodes.forEach((node, i) => {
            const w = node.offsetWidth;
            const h = node.offsetHeight;
            const { fx, fy } = this.relativeCenters[i];
            const left = Math.min(Math.max(fx * W - w / 2, padding), Math.max(padding, W - w - padding));
            const top = Math.min(Math.max(fy * H - h / 2, padding), Math.max(padding, H - h - padding));
            node.style.left = left + 'px';
            node.style.top = top + 'px';
        });

        this.calculateNodePositions();
        this.createEdgesWithCollisionCheck();
        this.sparks = [];
    }

    positionNodesRandomly() {
        const containerWidth = this.container.offsetWidth;
        const containerHeight = this.container.offsetHeight;
        const padding = LAYOUT_PADDING;
        // Minimum empty space between button edges; relaxed step by step if the container is too crowded
        const gaps = [80, 60, 40, 25];
        const attemptsPerGap = 150;
        const placedCenters = [];
        const placedRects = [];

        this.nodes.forEach((node, index) => {
            const w = node.offsetWidth;
            const h = node.offsetHeight;
            let placed = false;

            for (const gap of gaps) {
                for (let attempt = 0; attempt < attemptsPerGap && !placed; attempt++) {
                    const x = padding + Math.random() * Math.max(0, containerWidth - 2 * padding - w);
                    const y = padding + Math.random() * Math.max(0, containerHeight - 2 * padding - h);

                    const tooClose = placedRects.some(r =>
                        x < r.right + gap && x + w + gap > r.left &&
                        y < r.bottom + gap && y + h + gap > r.top
                    );

                    if (!tooClose) {
                        placedRects.push({ left: x, top: y, right: x + w, bottom: y + h });
                        placedCenters.push({ x: x + w / 2, y: y + h / 2 });
                        placed = true;
                    }
                }
                if (placed) break;
            }

            if (!placed) {
                const cx = (index + 1) * containerWidth / (this.nodes.length + 1);
                const cy = containerHeight / 2;
                placedCenters.push({ x: cx, y: cy });
                placedRects.push({ left: cx - w / 2, top: cy - h / 2, right: cx + w / 2, bottom: cy + h / 2 });
            }
        });

        // Store as fractions of the container so the layout scales on resize
        this.relativeCenters = placedCenters.map(c => ({
            fx: c.x / containerWidth,
            fy: c.y / containerHeight
        }));
    }

    calculateNodePositions() {
        this.nodePositions = [];
        this.buttonBounds = [];

        // Use layout offsets (not getBoundingClientRect) so hover scale/transitions don't skew them
        this.nodes.forEach(node => {
            const left = node.offsetLeft;
            const top = node.offsetTop;
            const width = node.offsetWidth;
            const height = node.offsetHeight;

            this.nodePositions.push({ x: left + width / 2, y: top + height / 2 });

            this.buttonBounds.push({
                left,
                top,
                right: left + width,
                bottom: top + height
            });
        });
    }

    createEdgesWithCollisionCheck() {
        this.edges = [];

        for (let i = 0; i < this.nodePositions.length; i++) {
            for (let j = i + 1; j < this.nodePositions.length; j++) {
                const fromPos = this.nodePositions[i];
                const toPos = this.nodePositions[j];

                let intersectsButton = false;

                for (let k = 0; k < this.buttonBounds.length; k++) {
                    if (k === i || k === j) continue;

                    if (this.lineIntersectsRect(
                        fromPos.x, fromPos.y,
                        toPos.x, toPos.y,
                        this.buttonBounds[k]
                    )) {
                        intersectsButton = true;
                        break;
                    }
                }

                if (!intersectsButton) {
                    this.edges.push({ fromPos, toPos });
                }
            }
        }
    }

    lineIntersectsRect(x1, y1, x2, y2, rect) {
        if (this.pointInRect(x1, y1, rect) || this.pointInRect(x2, y2, rect)) {
            return true;
        }

        const edges = [
            { x1: rect.left, y1: rect.top, x2: rect.right, y2: rect.top },
            { x1: rect.right, y1: rect.top, x2: rect.right, y2: rect.bottom },
            { x1: rect.left, y1: rect.bottom, x2: rect.right, y2: rect.bottom },
            { x1: rect.left, y1: rect.top, x2: rect.left, y2: rect.bottom }
        ];

        for (const edge of edges) {
            if (this.lineSegmentsIntersect(x1, y1, x2, y2, edge.x1, edge.y1, edge.x2, edge.y2)) {
                return true;
            }
        }

        return false;
    }

    pointInRect(x, y, rect) {
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    }

    lineSegmentsIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
        const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);

        if (Math.abs(denom) < 0.0001) {
            return false;
        }

        const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
        const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom;

        return t >= 0 && t <= 1 && u >= 0 && u <= 1;
    }

    spawnSparks() {
        const spawnSpark = () => {
            if (document.hidden || this.edges.length === 0) {
                setTimeout(spawnSpark, 1000);
                return;
            }

            const edge = this.edges[Math.floor(Math.random() * this.edges.length)];
            const reversed = Math.random() < 0.5;
            const start = reversed ? edge.toPos : edge.fromPos;
            const end = reversed ? edge.fromPos : edge.toPos;

            this.sparks.push({
                startX: start.x,
                startY: start.y,
                endX: end.x,
                endY: end.y,
                progress: 0,
                speed: 0.005 + Math.random() * 0.002,
                color: Math.random() < 0.5 ? '#ff006e' : '#00f0ff',
                size: 2 + Math.random() * 2
            });

            const nextDelay = 500 + Math.random() * 1500;
            setTimeout(spawnSpark, nextDelay);
        };

        spawnSpark();

        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) {
                this.sparks = [];
            }
        });
    }

    animate() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        // BREATHING EDGES - slow pulse effect
        const breathe = 0.1 + Math.sin(Date.now() / 2000) * 0.08; // Oscillates between 0.02-0.18

        this.ctx.strokeStyle = `rgba(0, 240, 255, ${breathe})`;
        this.ctx.lineWidth = 1;
        this.ctx.setLineDash([5, 5]);

        this.edges.forEach(edge => {
            this.ctx.beginPath();
            this.ctx.moveTo(edge.fromPos.x, edge.fromPos.y);
            this.ctx.lineTo(edge.toPos.x, edge.toPos.y);
            this.ctx.stroke();
        });

        this.ctx.setLineDash([]);

        // Draw sparks
        this.sparks = this.sparks.filter(spark => {
            spark.progress += spark.speed;

            if (spark.progress >= 1) {
                return false;
            }

            const x = spark.startX + (spark.endX - spark.startX) * spark.progress;
            const y = spark.startY + (spark.endY - spark.startY) * spark.progress;

            this.ctx.shadowBlur = 15;
            this.ctx.shadowColor = spark.color;
            this.ctx.fillStyle = spark.color;
            this.ctx.beginPath();
            this.ctx.arc(x, y, spark.size, 0, Math.PI * 2);
            this.ctx.fill();

            const trailLength = 0.1;
            const trailStart = Math.max(0, spark.progress - trailLength);
            const trailX = spark.startX + (spark.endX - spark.startX) * trailStart;
            const trailY = spark.startY + (spark.endY - spark.startY) * trailStart;

            this.ctx.shadowBlur = 5;
            this.ctx.strokeStyle = spark.color;
            this.ctx.lineWidth = 1;
            this.ctx.globalAlpha = 0.5;
            this.ctx.beginPath();
            this.ctx.moveTo(trailX, trailY);
            this.ctx.lineTo(x, y);
            this.ctx.stroke();
            this.ctx.globalAlpha = 1;

            return true;
        });

        this.ctx.shadowBlur = 0; // Reset shadow for next frame

        requestAnimationFrame(() => this.animate());
    }
}

window.addEventListener('load', () => {
    new GraphSparks('.buttons-container');
});