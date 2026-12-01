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

export function useLogoCropGestures(params: {
  visible: boolean;
  imageUri: string | null;
}) {
  const { visible, imageUri } = params;
  const [naturalSize, setNaturalSize] = useState<ImageSize>({ width: 300, height: 300 });
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<CropPan>({ x: 0, y: 0 });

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
    panRef.current = pan;
  }, [pan]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    if (visible && imageUri) {
      setZoom(1);
      zoomRef.current = 1;
      setPan({ x: 0, y: 0 });
      panRef.current = { x: 0, y: 0 };

      getImageDimensions(imageUri).then((size) => {
        setNaturalSize(size);
      });
    }
  }, [visible, imageUri]);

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

  const handlePointerMove = useCallback((e: any) => {
    if (e.pointerType === 'touch' || !isDraggingRef.current) return;
    const clientX = e.clientX ?? e.nativeEvent?.clientX ?? e.nativeEvent?.pageX ?? 0;
    const clientY = e.clientY ?? e.nativeEvent?.clientY ?? e.nativeEvent?.pageY ?? 0;
    const nextPan = {
      x: Math.round(dragStartRef.current.panX + (clientX - dragStartRef.current.x)),
      y: Math.round(dragStartRef.current.panY + (clientY - dragStartRef.current.y)),
    };
    panRef.current = nextPan;
    setPan(nextPan);
  }, []);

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

  const handleTouchMove = useCallback((e: any) => {
    const touches = e.touches || e.nativeEvent?.touches;
    if (!touches || touches.length === 0) return;

    if (touches.length >= 2 && pinchRef.current) {
      if (e.cancelable && e.preventDefault) e.preventDefault();
      const currentDist = getTouchesDistance(touches[0], touches[1]);
      if (pinchRef.current.initialDist > 0) {
        const factor = currentDist / pinchRef.current.initialDist;
        const nextZoom = Math.min(
          MAX_ZOOM,
          Math.max(MIN_ZOOM, Number((pinchRef.current.initialZoom * factor).toFixed(2)))
        );
        setZoom(nextZoom);
        zoomRef.current = nextZoom;

        const currentMid = getTouchesMidpoint(touches[0], touches[1]);
        const nextPan = {
          x: Math.round(pinchRef.current.initialPan.x + (currentMid.x - pinchRef.current.initialMid.x)),
          y: Math.round(pinchRef.current.initialPan.y + (currentMid.y - pinchRef.current.initialMid.y)),
        };
        panRef.current = nextPan;
        setPan(nextPan);
      }
      return;
    }

    if (touches.length === 1 && isDraggingRef.current) {
      const c = getTouchCoords(touches[0]);
      const nextPan = {
        x: Math.round(dragStartRef.current.panX + (c.x - dragStartRef.current.x)),
        y: Math.round(dragStartRef.current.panY + (c.y - dragStartRef.current.y)),
      };
      panRef.current = nextPan;
      setPan(nextPan);
    }
  }, []);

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

  const handleWheel = useCallback((e: any) => {
    if (e?.preventDefault) e.preventDefault();
    if (Platform.OS !== 'web') return;

    if (e?.ctrlKey) {
      const factor = Math.exp(-e.deltaY * 0.01);
      setZoom((prev) => {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((prev * factor).toFixed(2))));
        zoomRef.current = next;
        return next;
      });
    } else if (e?.deltaY) {
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom((prev) => {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((prev + delta).toFixed(2))));
        zoomRef.current = next;
        return next;
      });
    }
  }, []);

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
      if (!isDraggingRef.current) return;
      const nextPan = {
        x: Math.round(dragStartRef.current.panX + (e.clientX - dragStartRef.current.x)),
        y: Math.round(dragStartRef.current.panY + (e.clientY - dragStartRef.current.y)),
      };
      panRef.current = nextPan;
      setPan(nextPan);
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
  }, [visible, imageUri, handleTouchStart, handleTouchMove, handleTouchEnd, handleWheel]);

  const cropLayout = useMemo(
    () => computeCenteredCrop(naturalSize, zoom, pan, VIEWPORT_SIZE),
    [naturalSize, zoom, pan]
  );

  const handleZoomIn = useCallback(() => {
    setZoom((prev) => Math.min(MAX_ZOOM, Number((prev + 0.15).toFixed(2))));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((prev) => Math.max(MIN_ZOOM, Number((prev - 0.15).toFixed(2))));
  }, []);

  const handleFit = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleFill = useCallback(() => {
    setZoom(Number(cropLayout.fillScaleRatio.toFixed(2)));
    setPan({ x: 0, y: 0 });
  }, [cropLayout.fillScaleRatio]);

  const handleReset = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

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

          const canvasScale = OUTPUT_SIZE / VIEWPORT_SIZE;
          ctx.clearRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
          ctx.drawImage(
            img,
            cropLayout.imgLeft * canvasScale,
            cropLayout.imgTop * canvasScale,
            cropLayout.displayedWidth * canvasScale,
            cropLayout.displayedHeight * canvasScale
          );

          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => resolve(imageUri);
      img.src = imageUri;
    });
  }, [imageUri, cropLayout]);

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
    handleFit,
    handleFill,
    handleReset,
    exportCroppedDataUri,
  };
}
