import * as THREE from '../vendor/three/build/three.module.js';
import { Pass } from '../vendor/three/examples/jsm/postprocessing/Pass.js';
import { createLensPass, updateLensPass } from './lens.js';

function renderClipped(renderer, scene, camera, plane, target, { overlay = false, overrideMaterial = null } = {}) {
    const saved = {
        autoClear: renderer.autoClear,
        clippingPlanes: renderer.clippingPlanes,
        background: scene.background,
        overrideMaterial: scene.overrideMaterial
    };
    renderer.autoClear = false;
    renderer.clippingPlanes = [plane];
    if (overlay || overrideMaterial) scene.background = null;
    scene.overrideMaterial = overrideMaterial;

    renderer.setRenderTarget(target);
    if (overlay) renderer.clearDepth();
    else renderer.clear();
    renderer.render(scene, camera);

    renderer.autoClear = saved.autoClear;
    renderer.clippingPlanes = saved.clippingPlanes;
    scene.background = saved.background;
    scene.overrideMaterial = saved.overrideMaterial;
}

class ClippedRenderPass extends Pass {
    constructor(scene, camera, plane, { overlay }) {
        super();
        this.scene = scene;
        this.camera = camera;
        this.plane = plane;
        this.overlay = overlay;
        this.needsSwap = false;
    }

    render(renderer, _writeBuffer, readBuffer) {
        const target = this.renderToScreen ? null : readBuffer;
        renderClipped(renderer, this.scene, this.camera, this.plane, target, { overlay: this.overlay });
    }
}

class DepthPrepass extends Pass {
    constructor(scene, camera, plane) {
        super();
        this.scene = scene;
        this.camera = camera;
        this.plane = plane;
        this.needsSwap = false;
        this.material = new THREE.MeshBasicMaterial({ colorWrite: false });
        this.target = new THREE.WebGLRenderTarget(1, 1);
        this.target.depthTexture = new THREE.DepthTexture();
        this.target.depthTexture.type = THREE.UnsignedIntType;
    }

    setSize(width, height) {
        this.target.setSize(width, height);
    }

    render(renderer) {
        renderClipped(renderer, this.scene, this.camera, this.plane, this.target, {
            overrideMaterial: this.material
        });
    }
}

function updateDepthSplit(split, camera, center) {
    const towardCamera = camera.getWorldPosition(new THREE.Vector3()).sub(center).normalize();
    split.front.setFromNormalAndCoplanarPoint(towardCamera, center);
    split.back.copy(split.front).negate();
}

export function addBlackHolePasses(composer, scene, camera, center) {
    const split = { front: new THREE.Plane(), back: new THREE.Plane() };
    updateDepthSplit(split, camera, center);
    const depthPass = new DepthPrepass(scene, camera, split.back);
    const lensPass = createLensPass(center, depthPass.target.depthTexture);
    composer.addPass(depthPass);
    composer.addPass(new ClippedRenderPass(scene, camera, split.back, { overlay: false }));
    composer.addPass(lensPass);
    composer.addPass(new ClippedRenderPass(scene, camera, split.front, { overlay: true }));
    return { center, split, lensPass };
}

export function updateBlackHole(blackHole, camera, renderer) {
    camera.updateMatrixWorld();
    updateDepthSplit(blackHole.split, camera, blackHole.center);
    updateLensPass(blackHole.lensPass, camera, renderer);
}

export function computeDepthBehindHole(blackHole, point) {
    return blackHole.split.back.distanceToPoint(point);
}
