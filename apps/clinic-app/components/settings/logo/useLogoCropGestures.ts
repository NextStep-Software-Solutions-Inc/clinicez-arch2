import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Image, Platform } from 'react-native';

export const VIEWPORT_SIZE = 260;
export const OUTPUT_SIZE = 512;
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 4;

export interface ImageSize {
  width: number;
  height: number;
}

export interface CropPan {
  x: number;
  y: number;
}

export interface CenteredCropLayout {
  baseScale: number;
  fillScaleRatio: number;
  displayedWidth: number;
  displayedHeight: number;
  imgLeft: number;
  imgTop: number;
}

export function computeCenteredCrop(
  naturalSize: ImageSize,
  zoom: number,
  pan: CropPan,
  viewportSize: number = VIEWPORT_SIZE
): CenteredCropLayout {
  const safeW = naturalSize.width > 0 ? naturalSize.width : viewportSize;
  const safeH = naturalSize.height > 0 ? naturalSize.height : viewportSize;
  const baseScale = Math.min(viewportSize / safeW, viewportSize / safeH);
  const coverScale = Math.max(viewportSize / safeW, viewportSize / safeH);
  const fillScaleRatio = Math.max(1, coverScale / (baseScale || 1));

  const displayedWidth = safeW * baseScale * zoom;
  const displayedHeight = safeH * baseScale * zoom;
  const imgLeft = (viewportSize - displayedWidth) / 2 + pan.x;
  const imgTop = (viewportSize - displayedHeight) / 2 + pan.y;

  return {
    baseScale,
    fillScaleRatio,
    displayedWidth,
    displayedHeight,
    imgLeft,
    imgTop,
  };
}

export function getImageDimensions(uri: string): Promise<ImageSize> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof (window as any).Image !== 'undefined') {
      const img = new (window as any).Image();
      img.onload = () => {
        resolve({
          width: img.naturalWidth || 300,
          height: img.naturalHeight || 300,
        });
      };
      img.onerror = () => resolve({ width: 300, height: 300 });
      img.src = uri;
      return;
    }

    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      () => resolve({ width: 300, height: 300 })
    );
  });
}

function getTouchCoords(t: any): CropPan {
  return {
    x: t.clientX ?? t.pageX ?? 0,
    y: t.clientY ?? t.pageY ?? 0,
  };
}

function getTouchesDistance(t1: any, t2: any): number {
  const c1 = getTouchCoords(t1);
  const c2 = getTouchCoords(t2);
  return Math.hypot(c1.x - c2.x, c1.y - c2.y);
}

function getTouchesMidpoint(t1: any, t2: any): CropPan {
  const c1 = getTouchCoords(t1);
  const c2 = getTouchCoords(t2);
  return {
    x: (c1.x + c2.x) / 2,
    y: (c1.y + c2.y) / 2,
  };
}

function clampPanForViewport(
  candidate: CropPan,
  naturalSize: ImageSize,
  targetZoom: number,
  viewportSize: number,
  shouldClamp: boolean,
): CropPan {
  const rounded = {
    x: Math.round(candidate.x),
    y: Math.round(candidate.y),
  };
  if (!shouldClamp) return rounded;

  const layout = computeCenteredCrop(naturalSize, targetZoom, { x: 0, y: 0 }, viewportSize);
  const maxPanX = Math.floor(Math.abs(layout.displayedWidth - viewportSize) / 2);
  const maxPanY = Math.floor(Math.abs(layout.displayedHeight - viewportSize) / 2);

  return {
    x: Math.max(-maxPanX, Math.min(maxPanX, rounded.x)),
    y: Math.max(-maxPanY, Math.min(maxPanY, rounded.y)),
  };
}

export interface UseLogoCropGesturesParams {
  visible: boolean;
  imageUri: string | null;
  initialMode?: 'fit' | 'fill';
  viewportSize?: number;
  minZoom?: number;
  clampPan?: boolean;
}

export function useLogoCropGestures(params: UseLogoCropGesturesParams) {
  const {
    visible,
    imageUri,
    initialMode = 'fit',
    viewportSize = VIEWPORT_SIZE,
    minZoom = MIN_ZOOM,
    clampPan = false,
  } = params;

  const safeViewportSize = viewportSize > 0 ? viewportSize : VIEWPORT_SIZE;
  const safeMinZoom = Math.min(MAX_ZOOM, Math.max(0.1, minZoom));

  const [naturalSize, setNaturalSize] = useState<ImageSize>({ width: 300, height: 300 });
  const [zoom, setZoom] = useState<number>(() => Math.max(safeMinZoom, 1));
  const [pan, setPan] = useState<CropPan>({ x: 0, y: 0 });

  const naturalSizeRef = useRef<ImageSize>(naturalSize);
  const panRef = useRef<CropPan>(pan);
  const zoomRef = useRef<number>(zoom);
  const pinchRef = useRef<{
    initialDist: number;
    initialZoom: number;
    initialMid: CropPan;
    initialPan: CropPan;
  } | null>(null);
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const viewportWrapperRef = useRef<any>(null);

  useEffect(() => {
    naturalSizeRef.current = naturalSize;
  }, [naturalSize]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  const applyClampedPan = useCallback(
    (candidate: CropPan, targetZoom: number = zoomRef.current) => {
      const nextPan = clampPanForViewport(
        candidate,
        naturalSizeRef.current,
        targetZoom,
        safeViewportSize,
        clampPan,
      );
      panRef.current = nextPan;
      setPan(nextPan);
    },
    [safeViewportSize, clampPan],
  );

  const setZoomValue = useCallback(
    (nextZoomRaw: number) => {
      const clamped = Math.min(MAX_ZOOM, Math.max(safeMinZoom, Number(nextZoomRaw.toFixed(2))));
      zoomRef.current = clamped;
      setZoom(clamped);
      if (clampPan) {
        const nextPan = clampPanForViewport(
          panRef.current,
          naturalSizeRef.current,
          clamped,
          safeViewportSize,
          true,
        );
        panRef.current = nextPan;
        setPan(nextPan);
      }
    },
    [safeMinZoom, clampPan, safeViewportSize],
  );

  useEffect(() => {
    if (!visible || !imageUri) return undefined;

    let cancelled = false;
    const baseZoom = Math.max(safeMinZoom, 1);
    setZoom(baseZoom);
    zoomRef.current = baseZoom;
    setPan({ x: 0, y: 0 });
    panRef.current = { x: 0, y: 0 };

    getImageDimensions(imageUri).then((size) => {
      if (cancelled) return;
      naturalSizeRef.current = size;
      setNaturalSize(size);
      if (initialMode === 'fill') {
        const initialLayout = computeCenteredCrop(size, 1, { x: 0, y: 0 }, safeViewportSize);
        const fillZoom = Math.min(
          MAX_ZOOM,
          Math.max(safeMinZoom, Number(initialLayout.fillScaleRatio.toFixed(2))),
        );
        zoomRef.current = fillZoom;
        setZoom(fillZoom);
        panRef.current = { x: 0, y: 0 };
        setPan({ x: 0, y: 0 });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [visible, imageUri, initialMode, safeMinZoom, safeViewportSize]);

  useEffect(() => {
    if (!clampPan) return;
    const nextPan = clampPanForViewport(
      panRef.current,
      naturalSizeRef.current,
      zoomRef.current,
      safeViewportSize,
      true,
    );
    if (nextPan.x !== panRef.current.x || nextPan.y !== panRef.current.y) {
      panRef.current = nextPan;
      setPan(nextPan);
    }
  }, [safeViewportSize, clampPan]);

  const handlePointerDown = useCallback((e: any) => {
    if (e.pointerType === 'touch') return;
    isDraggingRef.current = true;
    const clientX = e.clientX ?? e.nativeEvent?.clientX ?? e.nativeEvent?.pageX ?? 0;
    const clientY = e.clientY ?? e.nativeEvent?.clientY ?? e.nativeEvent?.pageY ?? 0;
    dragStartRef.current = {
      x: clientX,
      y: clientY,
      panX: panRef.current.x,
      panY: panRef.current.y,
    };
  }, []);

  const handlePointerMove = useCallback(
    (e: any) => {
      if (e.pointerType === 'touch' || !isDraggingRef.current) return;
      const clientX = e.clientX ?? e.nativeEvent?.clientX ?? e.nativeEvent?.pageX ?? 0;
      const clientY = e.clientY ?? e.nativeEvent?.clientY ?? e.nativeEvent?.pageY ?? 0;
      applyClampedPan({
        x: dragStartRef.current.panX + (clientX - dragStartRef.current.x),
        y: dragStartRef.current.panY + (clientY - dragStartRef.current.y),
      });
    },
    [applyClampedPan],
  );

  const handlePointerUp = useCallback(() => {
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
    }
  }, []);

  const handleTouchStart = useCallback((e: any) => {
    const touches = e.touches || e.nativeEvent?.touches;
    if (!touches || touches.length === 0) return;

    if (touches.length >= 2) {
      if (e.cancelable && e.preventDefault) e.preventDefault();
      isDraggingRef.current = false;
      pinchRef.current = {
        initialDist: getTouchesDistance(touches[0], touches[1]),
        initialZoom: zoomRef.current,
        initialMid: getTouchesMidpoint(touches[0], touches[1]),
        initialPan: { ...panRef.current },
      };
      return;
    }

    if (touches.length === 1) {
      pinchRef.current = null;
      isDraggingRef.current = true;
      const c = getTouchCoords(touches[0]);
      dragStartRef.current = {
        x: c.x,
        y: c.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
    }
  }, []);

  const handleTouchMove = useCallback(
    (e: any) => {
      const touches = e.touches || e.nativeEvent?.touches;
      if (!touches || touches.length === 0) return;

      if (touches.length >= 2 && pinchRef.current) {
        if (e.cancelable && e.preventDefault) e.preventDefault();
        const currentDist = getTouchesDistance(touches[0], touches[1]);
        if (pinchRef.current.initialDist > 0) {
          const factor = currentDist / pinchRef.current.initialDist;
          const nextZoom = Math.min(
            MAX_ZOOM,
            Math.max(safeMinZoom, Number((pinchRef.current.initialZoom * factor).toFixed(2))),
          );
          setZoom(nextZoom);
          zoomRef.current = nextZoom;

          const currentMid = getTouchesMidpoint(touches[0], touches[1]);
          applyClampedPan(
            {
              x: pinchRef.current.initialPan.x + (currentMid.x - pinchRef.current.initialMid.x),
              y: pinchRef.current.initialPan.y + (currentMid.y - pinchRef.current.initialMid.y),
            },
            nextZoom,
          );
        }
        return;
      }

      if (touches.length === 1 && isDraggingRef.current) {
        const c = getTouchCoords(touches[0]);
        applyClampedPan({
          x: dragStartRef.current.panX + (c.x - dragStartRef.current.x),
          y: dragStartRef.current.panY + (c.y - dragStartRef.current.y),
        });
      }
    },
    [safeMinZoom, applyClampedPan],
  );

  const handleTouchEnd = useCallback((e: any) => {
    const touches = e.touches || e.nativeEvent?.touches;
    if (touches && touches.length === 1) {
      pinchRef.current = null;
      isDraggingRef.current = true;
      const c = getTouchCoords(touches[0]);
      dragStartRef.current = {
        x: c.x,
        y: c.y,
        panX: panRef.current.x,
        panY: panRef.current.y,
      };
      return;
    }

    if (!touches || touches.length === 0) {
      pinchRef.current = null;
      isDraggingRef.current = false;
    }
  }, []);

  const handleWheel = useCallback(
    (e: any) => {
      if (e?.preventDefault) e.preventDefault();
      if (Platform.OS !== 'web') return;

      if (e?.ctrlKey) {
        const factor = Math.exp(-e.deltaY * 0.01);
        setZoomValue(zoomRef.current * factor);
      } else if (e?.deltaY) {
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        setZoomValue(zoomRef.current + delta);
      }
    },
    [setZoomValue],
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const el = viewportWrapperRef.current;
    if (!el) return;

    const onNativeTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2 && e.cancelable) e.preventDefault();
      handleTouchStart(e);
    };
    const onNativeTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 && e.cancelable) e.preventDefault();
      handleTouchMove(e);
    };
    const onNativeTouchEnd = (e: TouchEvent) => {
      handleTouchEnd(e);
    };
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      handleWheel(e);
    };
    const onGlobalPointerMove = (e: MouseEvent) => {
      if ((e as PointerEvent).pointerType === 'touch' || !isDraggingRef.current) return;
      applyClampedPan({
        x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
        y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
      });
    };
    const onGlobalPointerUp = () => {
      isDraggingRef.current = false;
    };

    el.addEventListener('touchstart', onNativeTouchStart, { passive: false });
    el.addEventListener('touchmove', onNativeTouchMove, { passive: false });
    el.addEventListener('touchend', onNativeTouchEnd, { passive: false });
    el.addEventListener('touchcancel', onNativeTouchEnd, { passive: false });
    el.addEventListener('wheel', onNativeWheel, { passive: false });
    window.addEventListener('pointermove', onGlobalPointerMove);
    window.addEventListener('pointerup', onGlobalPointerUp);

    return () => {
      el.removeEventListener('touchstart', onNativeTouchStart);
      el.removeEventListener('touchmove', onNativeTouchMove);
      el.removeEventListener('touchend', onNativeTouchEnd);
      el.removeEventListener('touchcancel', onNativeTouchEnd);
      el.removeEventListener('wheel', onNativeWheel);
      window.removeEventListener('pointermove', onGlobalPointerMove);
      window.removeEventListener('pointerup', onGlobalPointerUp);
    };
  }, [visible, imageUri, handleTouchStart, handleTouchMove, handleTouchEnd, handleWheel, applyClampedPan]);

  const cropLayout = useMemo(
    () => computeCenteredCrop(naturalSize, zoom, pan, safeViewportSize),
    [naturalSize, zoom, pan, safeViewportSize],
  );

  const handleZoomIn = useCallback(() => {
    setZoomValue(zoomRef.current + 0.15);
  }, [setZoomValue]);

  const handleZoomOut = useCallback(() => {
    setZoomValue(zoomRef.current - 0.15);
  }, [setZoomValue]);

  const handleFit = useCallback(() => {
    const nextZoom = Math.max(safeMinZoom, 1);
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
    panRef.current = { x: 0, y: 0 };
    setPan({ x: 0, y: 0 });
  }, [safeMinZoom]);

  const handleFill = useCallback(() => {
    const nextZoom = Math.min(
      MAX_ZOOM,
      Math.max(safeMinZoom, Number(cropLayout.fillScaleRatio.toFixed(2))),
    );
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
    panRef.current = { x: 0, y: 0 };
    setPan({ x: 0, y: 0 });
  }, [cropLayout.fillScaleRatio, safeMinZoom]);

  const handleReset = useCallback(() => {
    const nextZoom =
      initialMode === 'fill'
        ? Math.min(MAX_ZOOM, Math.max(safeMinZoom, Number(cropLayout.fillScaleRatio.toFixed(2))))
        : Math.max(safeMinZoom, 1);
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
    panRef.current = { x: 0, y: 0 };
    setPan({ x: 0, y: 0 });
  }, [initialMode, cropLayout.fillScaleRatio, safeMinZoom]);

  const exportCroppedDataUri = useCallback(async (): Promise<string | null> => {
    if (!imageUri) return null;
    if (Platform.OS !== 'web' || typeof document === 'undefined') {
      return imageUri;
    }

    return new Promise<string>((resolve, reject) => {
      const img = new (window as any).Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = OUTPUT_SIZE;
          canvas.height = OUTPUT_SIZE;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(imageUri);
            return;
          }

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          const canvasScale = OUTPUT_SIZE / safeViewportSize;
          ctx.clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
          ctx.drawImage(
            img,
            cropLayout.imgLeft * canvasScale,
            cropLayout.imgTop * canvasScale,
            cropLayout.displayedWidth * canvasScale,
            cropLayout.displayedHeight * canvasScale,
          );

          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => resolve(imageUri);
      img.src = imageUri;
    });
  }, [imageUri, cropLayout, safeViewportSize]);

  return {
    zoom,
    pan,
    cropLayout,
    viewportWrapperRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleWheel,
    handleZoomIn,
    handleZoomOut,
    setZoomValue,
    handleFit,
    handleFill,
    handleReset,
    exportCroppedDataUri,
    minZoom: safeMinZoom,
    maxZoom: MAX_ZOOM,
    viewportSize: safeViewportSize,
    naturalSize,
  };
}
