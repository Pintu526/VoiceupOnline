import { here } from "../i18n/phrases";
import { Camera, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  analyzeDocumentPixels,
  calculateFrameMotion,
  canCaptureDocument,
  classifyDocumentQuality,
  type DocumentImageQuality,
  type RgbaPixelSource
} from "../documentIntelligence/quality.ts";
import { evaluateSmartCaptureFrame } from "../documentIntelligence/smartCapture.ts";
import { captureCorrectedDocumentFrame } from "./capture.ts";
import { CAMERA_UNAVAILABLE_MESSAGE, requestCompatibleCamera } from "./compatibility.ts";

interface DocumentCameraProps {
  onCapture: (file: File) => void;
  onClose: () => void;
  continuousMode?: boolean;
  autoCaptureDefault?: boolean;
  onCaptureSheet?: (file: File, sheetIndex: number, quality: DocumentImageQuality) => void;
}

const STATUS_LABELS = {
  document_not_detected: "Document not detected",
  poor: "Poor quality",
  almost_ready: "Almost ready",
  ready: "Ready to capture"
} as const;

export function DocumentCamera({
  onCapture,
  onClose,
  continuousMode = false,
  autoCaptureDefault = false,
  onCaptureSheet
}: DocumentCameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previousFrameRef = useRef<RgbaPixelSource | null>(null);
  const steadyFramesRef = useRef(0);
  const readyFramesRef = useRef(0);
  const lastAutoCaptureMsRef = useRef(0);
  const [quality, setQuality] = useState<DocumentImageQuality | null>(null);
  const [steady, setSteady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [capturing, setCapturing] = useState(false);
  const [autoCapture, setAutoCapture] = useState(autoCaptureDefault);
  const [capturedSheetCount, setCapturedSheetCount] = useState(0);
  const [continuousStatus, setContinuousStatus] = useState("");

  useEffect(() => {
    let cancelled = false;
    let intervalId: number | undefined;
    async function startCamera() {
      try {
        const stream = await requestCompatibleCamera(navigator.mediaDevices);
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        intervalId = window.setInterval(() => {
          if (!video.videoWidth || !video.videoHeight) return;
          const canvas = document.createElement("canvas");
          const scale = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
          const context = canvas.getContext("2d", { willReadFrequently: true });
          if (!context) return;
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const frame = context.getImageData(0, 0, canvas.width, canvas.height);
          const nextQuality = analyzeDocumentPixels(frame);
          const motion = calculateFrameMotion(previousFrameRef.current, frame);
          previousFrameRef.current = frame;
          steadyFramesRef.current = motion < 4 ? steadyFramesRef.current + 1 : 0;
          const nextSteady = steadyFramesRef.current >= 3;
          const nextStatus = classifyDocumentQuality(nextQuality, nextSteady);
          readyFramesRef.current = nextStatus === "ready" ? readyFramesRef.current + 1 : 0;
          setSteady(nextSteady);
          setQuality({
            ...nextQuality,
            status: nextStatus
          });
        }, 350);
      } catch {
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setCameraError(CAMERA_UNAVAILABLE_MESSAGE);
      }
    }
    void startCamera();
    return () => {
      cancelled = true;
      if (intervalId !== undefined) window.clearInterval(intervalId);
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const status = quality?.status ?? "document_not_detected";
  const captureEnabled = Boolean(quality && quality.corners && canCaptureDocument(quality, steady));
  const guidance = evaluateSmartCaptureFrame(quality, steady, readyFramesRef.current);

  const capture = useCallback(async () => {
    if (!captureEnabled || !quality?.corners || !videoRef.current || capturing) return;
    setCapturing(true);
    try {
      const file = await captureCorrectedDocumentFrame(videoRef.current, quality.corners);
      const nextCount = capturedSheetCount + 1;
      setCapturedSheetCount(nextCount);
      onCaptureSheet?.(file, nextCount, quality);
      onCapture(file);
      if (continuousMode) {
        setContinuousStatus(`Sheet #${nextCount} queued (Quality ${quality.overallScore}%). Position next sheet.`);
        steadyFramesRef.current = 0;
        readyFramesRef.current = 0;
        setSteady(false);
      }
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : "Document capture failed.");
    } finally {
      setCapturing(false);
    }
  }, [captureEnabled, capturedSheetCount, capturing, continuousMode, onCapture, onCaptureSheet, quality]);

  useEffect(() => {
    if (!autoCapture || !guidance.autoCaptureReady || !captureEnabled || capturing) return;
    const now = Date.now();
    if (now - lastAutoCaptureMsRef.current < 2500) return;
    lastAutoCaptureMsRef.current = now;
    void capture();
  }, [autoCapture, capture, captureEnabled, capturing, guidance.autoCaptureReady]);

  const guideStyle = quality?.corners ? {
    left: `${quality.corners.topLeft.x * 100}%`,
    top: `${quality.corners.topLeft.y * 100}%`,
    width: `${(quality.corners.topRight.x - quality.corners.topLeft.x) * 100}%`,
    height: `${(quality.corners.bottomLeft.y - quality.corners.topLeft.y) * 100}%`
  } : undefined;

  return (
    <div className="document-camera" role="dialog" aria-modal="true" aria-label={here("VoiceUp Document Camera")}>
      <div className="document-camera-toolbar">
        <strong>{here("VoiceUp Document Camera")}</strong>
        <div className="button-row" style={{ alignItems: "center" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem", minHeight: "44px" }}>
            <input
              type="checkbox"
              checked={autoCapture}
              onChange={(e) => setAutoCapture(e.target.checked)}
            />
            <Sparkles size={14} />{" "}{here("Auto-capture")}
          </label>
          <button type="button" className="secondary-button" onClick={onClose} aria-label={here("Close camera")}>
            <X size={20} />
          </button>
        </div>
      </div>
      <div className="document-camera-viewport" data-quality-status={status}>
        <video ref={videoRef} playsInline muted aria-label={here("Live document camera preview")} />
        <div className="document-camera-guide" style={guideStyle} aria-hidden="true" />
      </div>
      <div className="document-camera-quality" data-quality-status={status}>
        <strong>{STATUS_LABELS[status]}</strong>
        <span>{here("Quality")}{" "}{quality?.overallScore ?? 0}%</span>
      </div>
      <p className="field-hint" role="status" aria-live="polite" style={{ margin: "0.35rem 0" }}>
        <strong>{here("Smart Capture:")}</strong> {guidance.message} ({guidance.progressPercent}%)
      </p>
      {quality && (
        <div className="document-camera-metrics">
          <span>{here("Blur")}{" "}{quality.blurScore}%</span>
          <span>{here("Glare")}{" "}{Math.round(quality.glareRatio * 100)}%</span>
          <span>{here("Skew")}{" "}{quality.skewDegrees.toFixed(1)}°</span>
          <span>{here("Brightness")}{" "}{quality.brightnessScore}%</span>
          <span>{here("Contrast")}{" "}{quality.contrastScore}%</span>
          <span>{quality.pageInsideFrame ? here("Page inside frame") : here("Position page inside frame")}</span>
          <span>{steady ? here("Camera steady") : here("Hold camera steady")}</span>
        </div>
      )}
      {continuousMode && capturedSheetCount > 0 && (
        <p className="field-hint" role="status">
          {here("Captured sheets in session:")}{" "}<strong>{capturedSheetCount}</strong>{continuousStatus ? ` · ${continuousStatus}` : ""}
        </p>
      )}
      {quality?.warnings.map((warning) => (
        <p className="warning-message" key={warning}>{warning}</p>
      ))}
      {cameraError && <p className="error-message document-camera-unavailable">{cameraError}</p>}
      <button
        className="document-camera-capture"
        type="button"
        disabled={!captureEnabled || capturing}
        onClick={() => void capture()}
      >
        <Camera size={24} /> {capturing ? here("Processing...") : here("Capture document")}
      </button>
    </div>
  );
}
