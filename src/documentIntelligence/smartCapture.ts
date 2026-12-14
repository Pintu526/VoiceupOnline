import type { DocumentImageQuality } from "./quality.ts";

export interface SmartCaptureGuidance {
  code:
    | "ready"
    | "no_document"
    | "framing"
    | "glare"
    | "blur"
    | "skew"
    | "dark"
    | "overexposed"
    | "low_contrast"
    | "low_resolution"
    | "unsteady";
  message: string;
  autoCaptureReady: boolean;
  progressPercent: number;
}

/**
 * C1: Real-time AI Smart Capture coaching and auto-capture readiness evaluation.
 * Uses deterministic computer-vision telemetry (Laplacian blur, edge geometry, glare, skew, motion).
 */
export function evaluateSmartCaptureFrame(
  quality: DocumentImageQuality | null,
  steady: boolean,
  consecutiveReadyFrames = 0
): SmartCaptureGuidance {
  if (!quality || !quality.documentDetected) {
    return {
      code: "no_document",
      message: "Point camera squarely at the signature sheet on a contrasting surface.",
      autoCaptureReady: false,
      progressPercent: 10
    };
  }

  if (!quality.pageInsideFrame) {
    return {
      code: "framing",
      message: "Move slightly back or center the sheet so all 4 corners fit inside the guide.",
      autoCaptureReady: false,
      progressPercent: 30
    };
  }

  if (quality.glareRatio > 0.12) {
    return {
      code: "glare",
      message: `Glare detected (${Math.round(quality.glareRatio * 100)}%). Tilt sheet slightly away from direct light.`,
      autoCaptureReady: false,
      progressPercent: 45
    };
  }

  if (Math.abs(quality.skewDegrees) > 6.5) {
    return {
      code: "skew",
      message: `Sheet tilted (${quality.skewDegrees.toFixed(1)}°). Hold phone parallel to the page.`,
      autoCaptureReady: false,
      progressPercent: 55
    };
  }

  if (quality.brightness < 65) {
    return {
      code: "dark",
      message: "Scene too dark. Move to brighter light before capturing.",
      autoCaptureReady: false,
      progressPercent: 50
    };
  }

  if (quality.brightness > 225) {
    return {
      code: "overexposed",
      message: "Image overexposed. Reduce direct light on the paper.",
      autoCaptureReady: false,
      progressPercent: 50
    };
  }

  if (quality.blurScore < 55) {
    return {
      code: "blur",
      message: `Focus blurred (${quality.blurScore}%). Tap screen or pause briefly to focus.`,
      autoCaptureReady: false,
      progressPercent: 60
    };
  }

  if (quality.contrastScore < 40) {
    return {
      code: "low_contrast",
      message: "Low ink contrast detected. Ensure even lighting across the sheet.",
      autoCaptureReady: false,
      progressPercent: 65
    };
  }

  if (quality.resolutionScore < 60) {
    return {
      code: "low_resolution",
      message: "Move slightly closer so handwriting remains sharp.",
      autoCaptureReady: false,
      progressPercent: 65
    };
  }

  if (!steady) {
    return {
      code: "unsteady",
      message: "Hold steady for automatic capture...",
      autoCaptureReady: false,
      progressPercent: 85
    };
  }

  const ready = quality.overallScore >= 75 && consecutiveReadyFrames >= 2;
  return {
    code: "ready",
    message: ready ? "Optimal quality locked — capturing cleanly." : "Quality verified — hold steady...",
    autoCaptureReady: ready,
    progressPercent: 100
  };
}
