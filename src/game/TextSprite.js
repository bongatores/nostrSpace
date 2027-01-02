import * as THREE from 'three';

function createTextCanvas(text, styles = {}) {
  const {
    color,
    fillStyle = color || '#e2e8f0',
    fontFamily = 'system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif',
    fontSize = 48,
    fontWeight = '600',
    lineHeight = 1.15,
    strokeStyle = 'rgba(3, 6, 17, 0.78)',
    lineWidth = 5,
    padding = 8,
  } = styles;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const lines = String(text ?? '').split('\n');
  const font = `${fontWeight} ${fontSize}px ${fontFamily}`.trim();
  ctx.font = font;

  let maxWidth = 1;
  for (const line of lines) {
    maxWidth = Math.max(maxWidth, Math.ceil(ctx.measureText(line).width));
  }
  const lineH = Math.ceil(fontSize * lineHeight);
  const width = Math.max(2, maxWidth + padding * 2 + lineWidth * 2);
  const height = Math.max(2, lineH * lines.length + padding * 2 + lineWidth * 2);

  canvas.width = width;
  canvas.height = height;

  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  for (let i = 0; i < lines.length; i += 1) {
    const x = width / 2;
    const y = padding + lineWidth + i * lineH + lineH / 2;
    if (strokeStyle && lineWidth > 0) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.strokeText(lines[i], x, y);
    }
    ctx.fillStyle = fillStyle;
    ctx.fillText(lines[i], x, y);
  }

  return { canvas, width, height };
}

/**
 * Pure Three.js replacement for Enable3D's FLAT.TextTexture.
 * Renders crisp 2D canvas text into a CanvasTexture sized in pixels.
 */
export class TextTexture extends THREE.CanvasTexture {
  constructor(text, styles = {}) {
    const { canvas, width, height } = createTextCanvas(text, styles);
    super(canvas);
    this._text = String(text ?? '');
    this._styles = styles;
    this._pixelWidth = width;
    this._pixelHeight = height;
    this.colorSpace = THREE.SRGBColorSpace;
    this.minFilter = THREE.LinearFilter;
    this.magFilter = THREE.LinearFilter;
    this.generateMipmaps = false;
    this.needsUpdate = true;
  }

  getText() {
    return this._text;
  }

  getStyles() {
    return this._styles;
  }
}

/**
 * Pure Three.js replacement for Enable3D's FLAT.TextSprite.
 * Keeps the exact `setScale(x, y)` pixel-to-world multiplier contract.
 */
export class TextSprite extends THREE.Sprite {
  constructor(texture) {
    const material = new THREE.SpriteMaterial({
      map: texture,
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
    });
    super(material);
    this._internalScale = { x: 1, y: 1 };
    this._syncTexture(texture);
    this.setScale(1, 1);
  }

  _syncTexture(texture) {
    if (!texture) return;
    this.material.map = texture;
    this.textureWidth = texture._pixelWidth || texture.width || texture.image?.width || 1;
    this.textureHeight = texture._pixelHeight || texture.height || texture.image?.height || 1;
    this.material.needsUpdate = true;
  }

  setScale(x, y = x) {
    this._internalScale.x = x;
    this._internalScale.y = y;
    this.scale.set(x * this.textureWidth, y * this.textureHeight, 1);
    return this;
  }

  setText(text, styles) {
    const prev = this.material.map;
    const nextStyles = styles || prev?.getStyles?.() || {};
    const nextTex = new TextTexture(text, nextStyles);
    this._syncTexture(nextTex);
    this.setScale(this._internalScale.x, this._internalScale.y);
    prev?.dispose?.();
  }

  dispose() {
    this.material.map?.dispose?.();
    this.material.dispose();
  }
}
