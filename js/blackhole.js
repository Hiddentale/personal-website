import * as THREE from '../vendor/three/build/three.module.js';
import { Pass } from '../vendor/three/examples/jsm/postprocessing/Pass.js';
import { createLensPass, updateLensPass } from './lens.js';

// The scene is split at the black hole's depth. The part behind is rendered first and gets
// lensed; the part in front is drawn over the lensed image afterwards (overlay) and stays
// unbent. Rendering happens in these passes:
//   1. DepthPrepass: depth of the back part, so lensing knows how far behind the hole things are
//   2. ClippedRenderPass (back): color of the back part
//   3. lens pass: bends the back part around the hole and draws the shadow
//   4. ClippedRenderPass (front, overlay): the front part on top

function renderClipped(renderer, scene, camera, plane, target, { overlay = false, overrideMaterial = null } = {}) {
    const saved = {
        autoClear: renderer.autoClear,
        clippingPlanes: renderer.clippingPlanes,
        background: scene.background,
        overrideMaterial: scene.overrideMaterial
    };
    renderer.autoClear = false;
    renderer.clippingPlanes = [plane];
    // An overlay keeps the lensed image underneath, and a depth render has no use for it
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

    // Draws into readBuffer like RenderPass does, so the next pass reads this result
    render(renderer, _writeBuffer, readBuffer) {
        const target = this.renderToScreen ? null : readBuffer;
        renderClipped(renderer, this.scene, this.camera, this.plane, target, { overlay: this.overlay });
    }
}

// Renders into its own target and leaves the composer's buffers untouched
class DepthPrepass extends Pass {
    constructor(scene, camera, plane) {
        super();
        this.scene = scene;
        this.camera = camera;
        this.plane = plane;
        this.needsSwap = false;
        this.material = new THREE.MeshBasicMaterial({ colorWrite: false });
        this.target = new THREE.WebGLRenderTarget(1, 1);
        // 24-bit depth: 16-bit is too coarse to tell ring surfaces apart at this distance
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

// Three.js keeps the side of a clipping plane its normal points to. The passes hold these
// planes by reference, so updating them in place moves the split for every pass.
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

// Positive for points behind the hole's depth, which are the ones that get lensed
export function computeDepthBehindHole(blackHole, point) {
    return blackHole.split.back.distanceToPoint(point);
}
