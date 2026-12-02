"use client";

import React, { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export interface CaptchaTrail {
  x: number[];
  y: number[];
}

interface CaptchaSliderProps {
  background: string;
  slider: string;
  top: number;
  width?: number;
  locale: "fa" | "en";
  onComplete: (solution: number, trail: CaptchaTrail) => void;
  onCancel: () => void;
}

const MAX_TRAIL_SIZE = 50;

export function CaptchaSlider({
  background,
  slider,
  top,
  width = 280,
  locale,
  onComplete,
  onCancel,
}: CaptchaSliderProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [position, setPosition] = useState(0);
  const [effectiveWidth, setEffectiveWidth] = useState(width);
  const [dimensions, setDimensions] = useState({
    bg: { width: 221, height: 110 },
    slider: { width: 44, height: 44 },
  });

  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const startClientXRef = useRef(0);
  const offsetRef = useRef(0);
  const positionRef = useRef(0);
  const hasMovedRef = useRef(false);
  const xTrailRef = useRef<number[]>([]);
  const yTrailRef = useRef<number[]>([]);

  useEffect(() => {
    activePointerIdRef.current = null;
    positionRef.current = 0;
    hasMovedRef.current = false;
    xTrailRef.current = [];
    yTrailRef.current = [];
    setPosition(0);
    setIsDragging(false);

    const img = new Image();
    img.onload = () =>
      setDimensions((p) => ({
        ...p,
        bg: { width: img.width, height: img.height },
      }));
    img.src = `data:image/png;base64,${background}`;
  }, [background, slider]);

  useEffect(() => {
    const img = new Image();
    img.onload = () =>
      setDimensions((p) => ({
        ...p,
        slider: { width: img.width, height: img.height },
      }));
    img.src = `data:image/png;base64,${slider}`;
  }, [slider]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const syncWidth = () => {
      const available = el.clientWidth;
      if (available > 0) {
        setEffectiveWidth(Math.min(width, Math.max(220, available)));
      }
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width]);

  const scale = effectiveWidth / (dimensions.bg.width || 1);
  const containerHeight = dimensions.bg.height * scale;
  const scaledSliderWidth = dimensions.slider.width * scale;
  const scaledSliderHeight = dimensions.slider.height * scale;
  const maxPosition = Math.max(0, effectiveWidth - scaledSliderWidth);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (!stageRect) return;

    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }

    activePointerIdRef.current = e.pointerId;
    startClientXRef.current = e.clientX;
    offsetRef.current = e.clientX - stageRect.left - positionRef.current;
    hasMovedRef.current = false;
    xTrailRef.current = [];
    yTrailRef.current = [];
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (!stageRect) return;

    e.preventDefault();
    let newX = e.clientX - stageRect.left - offsetRef.current;
    newX = Math.max(0, Math.min(newX, maxPosition));

    if (Math.abs(e.clientX - startClientXRef.current) >= 3 || newX > 2) {
      hasMovedRef.current = true;
    }

    positionRef.current = newX;
    setPosition(newX);

    xTrailRef.current = [
      ...xTrailRef.current.slice(-MAX_TRAIL_SIZE + 1),
      Math.round(newX),
    ];
    yTrailRef.current = [
      ...yTrailRef.current.slice(-MAX_TRAIL_SIZE + 1),
      Math.round(e.clientY - stageRect.top),
    ];
  };

  const finishDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    submit: boolean,
  ) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    setIsDragging(false);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (submit && hasMovedRef.current) {
      const originalPosition = Math.round(positionRef.current / (scale || 1));
      onComplete(originalPosition, {
        x: xTrailRef.current,
        y: yTrailRef.current,
      });
    }
  };

  return (
    <div
      ref={boxRef}
      dir="ltr"
      className="flex flex-col items-center gap-3 rounded-xl border border-border bg-secondary/40 p-4"
      onContextMenu={(e) => e.preventDefault()}
    >
      <p className="text-center text-xs text-muted-foreground">
        {locale === "fa"
          ? "پازل امنیتی Windscribe را بکشید تا در جای درست قرار بگیرد:"
          : "Slide the puzzle piece into the matching slot:"}
      </p>

      <div
        ref={stageRef}
        className="relative overflow-hidden rounded-lg border border-border select-none touch-none"
        style={{ width: `${effectiveWidth}px`, height: `${containerHeight}px` }}
        onDragStart={(e) => e.preventDefault()}
      >
        <img
          src={`data:image/png;base64,${background}`}
          alt="CAPTCHA background"
          draggable={false}
          className="pointer-events-none block size-full"
        />
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishDrag(e, true)}
          onPointerCancel={(e) => finishDrag(e, false)}
          className="absolute select-none touch-none"
          style={{
            top: `${top * scale}px`,
            left: `${position}px`,
            width: `${scaledSliderWidth}px`,
            height: `${scaledSliderHeight}px`,
            cursor: isDragging ? "grabbing" : "grab",
          }}
        >
          <img
            src={`data:image/png;base64,${slider}`}
            alt="CAPTCHA piece"
            draggable={false}
            className="pointer-events-none size-full"
          />
        </div>
      </div>

      <div
        className="relative flex h-9 items-center overflow-hidden rounded-full border border-border bg-background select-none touch-none"
        style={{ width: `${effectiveWidth}px` }}
        onDragStart={(e) => e.preventDefault()}
      >
        <div
          className="pointer-events-none absolute inset-y-0 left-0 bg-primary/25"
          style={{ width: `${position + 18}px` }}
        />
        <span className="pointer-events-none w-full text-center text-xs text-muted-foreground">
          {locale === "fa" ? "اسلایدر را بکشید →" : "Drag slider →"}
        </span>
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishDrag(e, true)}
          onPointerCancel={(e) => finishDrag(e, false)}
          className="absolute top-0.5 flex size-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground shadow"
          style={{
            left: `${position}px`,
            cursor: isDragging ? "grabbing" : "grab",
          }}
        >
          ⇄
        </div>
      </div>

      <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
        {locale === "fa" ? "انصراف" : "Cancel"}
      </Button>
    </div>
  );
}
