// The scene is split at the black hole's depth. The part behind is rendered first and gets
// lensed; the part in front is drawn over the lensed image afterwards (overlay) and stays
// unbent. Rendering happens in these passes:
//   1. DepthPrepass: depth of the back part, so lensing knows how far behind the hole things are
//   2. ClippedRenderPass (back): color of the back part
//   3. lens pass: bends the back part around the hole and draws the shadow
//   4. ClippedRenderPass (front, overlay): the front part on top

function renderClipped(renderer, scene, camera, plane, target, { overlay = false, overrideMaterial = null } = {}) {
    const autoClear = renderer.autoClear;
    const background = scene.background;
    renderer.autoClear = false;
    renderer.clippingPlanes = [plane];
    // An overlay keeps the lensed image underneath, and a depth render has no use for it
    if (overlay || overrideMaterial) scene.background = null;
    scene.overrideMaterial = overrideMaterial;

    renderer.setRenderTarget(target);
    if (overlay) renderer.clearDepth();
    else renderer.clear();
    renderer.render(scene, camera);

    scene.overrideMaterial = null;
    scene.background = background;
    renderer.clippingPlanes = [];
    renderer.autoClear = autoClear;
}

class ClippedRenderPass extends THREE.Pass {
    constructor(scene, camera, plane, overlay) {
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
class DepthPrepass extends THREE.Pass {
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

function createLensPass(center, depthTexture) {
    return new THREE.ShaderPass({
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
            holeCenter: { value: new THREE.Vector3(center.x, center.y, 0) }
        },
        vertexShader: LENS_VERTEX_SHADER,
        fragmentShader: LENS_FRAGMENT_SHADER
    });
}

function updateLensPass(pass, camera, renderer) {
    const uniforms = pass.uniforms;
    camera.updateMatrixWorld();
    renderer.getDrawingBufferSize(uniforms.resolution.value);
    uniforms.cameraNear.value = camera.near;
    uniforms.cameraFar.value = camera.far;
    uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse);
    uniforms.cameraWorld.value.copy(camera.matrixWorld);
    uniforms.viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.cameraPos.value.setFromMatrixPosition(camera.matrixWorld);
}

// Three.js keeps the side of a clipping plane its normal points to
function computeDepthSplit(camera, center) {
    const hole = new THREE.Vector3(center.x, center.y, 0);
    const towardCamera = camera.position.clone().sub(hole).normalize();
    const front = new THREE.Plane().setFromNormalAndCoplanarPoint(towardCamera, hole);
    const back = front.clone().negate();
    return { front, back };
}

function addBlackHolePasses(composer, scene, camera, center) {
    const split = computeDepthSplit(camera, center);
    const depthPass = new DepthPrepass(scene, camera, split.back);
    const lensPass = createLensPass(center, depthPass.target.depthTexture);
    composer.addPass(depthPass);
    composer.addPass(new ClippedRenderPass(scene, camera, split.back, false));
    composer.addPass(lensPass);
    composer.addPass(new ClippedRenderPass(scene, camera, split.front, true));
    return lensPass;
}
