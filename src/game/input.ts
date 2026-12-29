export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  drift: boolean;
  lookYaw: number;
  lookPitch: number;
  isDragging: boolean;
}

export interface InputCallbacks {
  onCycleCamera?: () => void;
  onReturnToRoad?: () => void;
  onCycleTime?: () => void;
  onToggleRain?: () => void;
  onToggleMute?: () => void;
  onTogglePause?: () => void;
  onToggleDebug?: () => void;
}

export class InputController {
  public readonly state: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    drift: false,
    lookYaw: 0,
    lookPitch: 0,
    isDragging: false,
  };

  private lastX = 0;
  private lastY = 0;
  private domElement: HTMLElement;
  private callbacks: InputCallbacks;
  private enabled = false;

  constructor(domElement: HTMLElement, callbacks: InputCallbacks) {
    this.domElement = domElement;
    this.callbacks = callbacks;

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
  }

  public setDrivingEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearMovement();
    }
  }

  public clearMovement(): void {
    this.state.forward = false;
    this.state.backward = false;
    this.state.left = false;
    this.state.right = false;
    this.state.drift = false;
  }

  private handleBlur = (): void => {
    this.clearMovement();
    this.state.isDragging = false;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    // Allow typing inside text/number inputs (like seed input in pause menu)
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      if (e.code === 'Escape') {
        target.blur();
      }
      return;
    }

    if (e.code === 'F3') {
      e.preventDefault();
      this.callbacks.onToggleDebug?.();
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      this.callbacks.onTogglePause?.();
      return;
    }
    if (e.code === 'KeyM' && !e.repeat) {
      this.callbacks.onToggleMute?.();
      return;
    }

    if (!this.enabled) return;

    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        e.preventDefault();
        this.state.forward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        e.preventDefault();
        this.state.backward = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        e.preventDefault();
        this.state.left = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        e.preventDefault();
        this.state.right = true;
        break;
      case 'Space':
        e.preventDefault();
        this.state.drift = true;
        break;
      case 'KeyC':
        if (!e.repeat) this.callbacks.onCycleCamera?.();
        break;
      case 'KeyR':
        if (!e.repeat) this.callbacks.onReturnToRoad?.();
        break;
      case 'KeyT':
        if (!e.repeat) this.callbacks.onCycleTime?.();
        break;
      case 'KeyY':
        if (!e.repeat) this.callbacks.onToggleRain?.();
        break;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.state.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.state.backward = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.state.left = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.state.right = false;
        break;
      case 'Space':
        this.state.drift = false;
        break;
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (!this.enabled || e.button !== 0) return;
    this.state.isDragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.state.isDragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.state.lookYaw -= dx * 0.0055;
    this.state.lookPitch = Math.max(-0.28, Math.min(0.65, this.state.lookPitch + dy * 0.0042));
  };

  private handlePointerUp = (): void => {
    this.state.isDragging = false;
  };

  public update(dt: number): void {
    // Gently ease mouse-look back behind the jeep when not dragging
    if (!this.state.isDragging) {
      const k = 1 - Math.exp(-2.8 * dt);
      this.state.lookYaw += (0 - this.state.lookYaw) * k;
      this.state.lookPitch += (0 - this.state.lookPitch) * k;
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
  }
}
