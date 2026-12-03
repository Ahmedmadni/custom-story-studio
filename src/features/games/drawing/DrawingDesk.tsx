import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  SlidersHorizontal,
  X,
  Download,
  Eraser,
  PaintBucket,
  PenLine,
  FileDown,
  Hand,
  Pipette,
  Redo2,
  Undo2,
  ZoomIn,
  ZoomOut,
  Layers,
  Film,
  Circle,
  Square,
} from "lucide-react";
import { PenRack } from "./PenRack";
import { ColorPalette } from "./ColorPalette";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { COLORS } from "../games-data";
import {
  DEFAULT_TOOL_SETTINGS,
  ignoreTouch,
  isStylusEraser,
  rememberColor,
  savedColors,
  savedToolSettings,
  stylusSamplePressure,
  type PaintTool,
  type ToolSetting,
} from "./controls";
import {
  PAPER,
  PAPER_HEIGHT,
  applyMark,
  fillArea,
  replay,
  segment,
  sealOutlineGaps,
  smoothStroke,
  supportsRoundedStroke,
  usesWholeStroke,
  type Mark,
  type Point,
  type Tool,
} from "./paint";
import { drawingStorageKey, hasPaintAfterClear, lastSavedDrawingKey } from "./progress";
import { composeArtwork, composeLayeredArtwork } from "./export-artwork";
import { LayerPanel } from "./LayerPanel";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ArtworkReplayPlayer } from "./ArtworkReplayPlayer";
import { createArtworkReplay } from "./artwork-replay";
import { createSessionPlayback, type PlaybackSource } from "./playback-source";
import { encodeSessionFile, decodeSessionFile, MAX_SESSION_FILE_BYTES } from "./session-file";
import type { StrokeTiming } from "./progressive-stroke";
import { startSessionTimeline, recordSessionFrame, stopSessionTimeline, SESSION_LIMITS, type SessionTimeline } from "./session-timeline";
import { appendLayerMark, applyLayerCommand, fromFlatHistory, type LayerCommand } from "./layers";
import { createLayerHistory, commitLayerHistory, selectHistoryLayer, stepLayerHistory, MAX_LAYER_HISTORY, type LayerHistory } from "./layer-history";
import { persistLayeredDrawing, readLayeredSnapshot } from "./layer-storage";
import { createLiveLayerRenderer } from "./live-layers";

import { paperPoint, visitPointerSamples } from "./pointer";
import { createPreviewFrames } from "./preview-frames";
import { DrawingStorageConflict, persistDrawing } from "./drawing-storage";

type DeskTool = Tool | "picker" | "pan";

const widths = [
  { value: 10, name: "رفيع" },
  { value: 24, name: "متوسط" },
  { value: 48, name: "عريض" },
];
const fillOptions = [
  { value: 8, name: "دقيق" },
  { value: 28, name: "متوازن" },
  { value: 56, name: "واسع" },
];
const recentColorsKey = "kidzy:desk:recent-colors:v1";
const penOnlyKey = "kidzy:desk:pen-only:v1";
const toolSettingsKey = "kidzy:desk:tool-settings:v1";
const fillToleranceKey = "kidzy:desk:fill-tolerance:v1";
const activeColorKey = "kidzy:desk:active-color:v1";
const activeToolKey = "kidzy:desk:active-tool:v1";

export function DrawingDesk({ id, title }: { id: string; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  const [toolPreview, setToolPreview] = useState<HTMLCanvasElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pendingTouch = useRef<{ pointer: number; at: Point } | null>(null);
  const gesture = useRef<{
    distance: number;
    zoom: number;
    center: { x: number; y: number };
  } | null>(null);
  const zoomAnchor = useRef<{ x: number; y: number; clientX: number; clientY: number } | null>(
    null,
  );
  const art = useRef<HTMLImageElement | null>(null);
  const boundary = useRef<Uint8Array>(new Uint8Array(0));
  const history = useRef<{ done: Mark[]; undone: Mark[] }>({ done: [], undone: [] });
  const layerHistory = useRef<LayerHistory | null>(null);
  const [layerRenderer] = useState(createLiveLayerRenderer);
  const [layersOpen, setLayersOpen] = useState(false);
  const [replaySnapshot, setReplaySnapshot] = useState<PlaybackSource | null>(null);
  const sessionRef = useRef<SessionTimeline | null>(null);
  const [session, setSession] = useState<SessionTimeline | null>(null);
  const [sessionError, setSessionError] = useState("");
  const [sessionNotice, setSessionNotice] = useState("");
  const [sessionFileSaved, setSessionFileSaved] = useState(false);
  const [sessionImporting, setSessionImporting] = useState(false);
  const sessionInput = useRef<HTMLInputElement>(null);
  const sessionImportToken = useRef<object | null>(null);
  const recording = !!session && !session.stopped;
  const replayTrigger = useRef<HTMLButtonElement>(null);
  const sessionReplayTrigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const savedSnapshot = useRef<{ key: string; raw: string | null } | null>(null);
  const active = useRef<{ pointer: number; mark: Mark; timing?: { sessionStartedAt: number; layerId: string; sampleTimes: number[] } } | null>(null);
  const [previewFrames] = useState(() =>
    createPreviewFrames((draw) => requestAnimationFrame(draw), (frame) => cancelAnimationFrame(frame)),
  );
  const panning = useRef<{
    pointer: number;
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const lastPaintTool = useRef<Tool>("brush");
  const lastPenAt = useRef(0);
  const [counts, setCounts] = useState([0, 0]);
  const [tool, setTool] = useState<DeskTool>("brush");
  const [color, setColor] = useState(COLORS[0].hex);
  const [toolSettings, setToolSettings] = useState(() => savedToolSettings(null));
  const [toolSettingsLoaded, setToolSettingsLoaded] = useState(false);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [fillTolerance, setFillTolerance] = useState(28);
  const [fillMode, setFillMode] = useState<"paint" | "erase">("paint");
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState("");
  const [saveWarning, setSaveWarning] = useState("");
  const [unsaved, setUnsaved] = useState(false);
  useEffect(() => {
    if (!unsaved && !(session && session.frames.length > 1 && !sessionFileSaved)) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved, session, sessionFileSaved]);
  const [zoom, setZoom] = useState(1);

  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    if (!anchor || !paper.current || !viewport.current) return;
    zoomAnchor.current = null;
    const box = paper.current.getBoundingClientRect();
    viewport.current.scrollLeft += box.left + box.width * anchor.x - anchor.clientX;
    viewport.current.scrollTop += box.top + box.height * anchor.y - anchor.clientY;
  }, [zoom]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [recentColors, setRecentColors] = useState<string[]>([]);
  const [penOnly, setPenOnly] = useState(false);
  const storageKey = drawingStorageKey(id);
  const layered = layerHistory.current?.present;
  const marks = layered ? layered.layers.find(layer => layer.id === layered.activeLayerId)!.marks : history.current.done;
  let lastClear = -1;
  for (let i = marks.length - 1; i >= 0; i--) {
    if (marks[i].tool === "clear") {
      lastClear = i;
      break;
    }
  }
  const activeLayer = layered?.layers.find(layer => layer.id === layered.activeLayerId);
  const canClear = marks.length > lastClear + 1 && (!activeLayer || (activeLayer.visible && !activeLayer.locked));
  const setting =
    tool in DEFAULT_TOOL_SETTINGS ? toolSettings[tool as PaintTool] : toolSettings.brush;
  const { size, opacity, nibAngle = 36 } = setting;

  function chooseTool(next: DeskTool) {
    if (next === tool && next in DEFAULT_TOOL_SETTINGS) setSettingsOpen(true);
    setTool(next);
    if (next !== "picker" && next !== "pan") lastPaintTool.current = next;
  }
  function updateToolSetting(change: Partial<ToolSetting>) {
    if (!(tool in DEFAULT_TOOL_SETTINGS)) return;
    const selectedTool = tool as PaintTool;
    setToolSettings((current) => ({
      ...current,
      [selectedTool]: { ...current[selectedTool], ...change },
    }));
  }

  useEffect(() => {
    try {
      setRecentColors(savedColors(JSON.parse(localStorage.getItem(recentColorsKey) ?? "[]")));
      setPenOnly(localStorage.getItem(penOnlyKey) === "true");
      const previousColor = localStorage.getItem(activeColorKey);
      if (previousColor && /^#[0-9a-f]{6}$/i.test(previousColor)) {
        setColor(previousColor.toLowerCase());
      }
      const previousTool = localStorage.getItem(activeToolKey);
      if (
        previousTool === "fill" ||
        (previousTool && Object.hasOwn(DEFAULT_TOOL_SETTINGS, previousTool))
      ) {
        const restoredTool = previousTool as PaintTool | "fill";
        setTool(restoredTool);
        lastPaintTool.current = restoredTool;
      }
    } catch {
      // Browser storage can be disabled; the controls still work for this session.
    }
    setPreferencesLoaded(true);
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    try {
      localStorage.setItem(activeColorKey, color);
      if (tool !== "picker" && tool !== "pan") localStorage.setItem(activeToolKey, tool);
    } catch {
      // Keep the choice available for this session.
    }
  }, [color, tool, preferencesLoaded]);

  useEffect(() => {
    try {
      setToolSettings(
        savedToolSettings(JSON.parse(localStorage.getItem(toolSettingsKey) ?? "null")),
      );
      const savedTolerance = Number(localStorage.getItem(fillToleranceKey));
      if (fillOptions.some((option) => option.value === savedTolerance)) {
        setFillTolerance(savedTolerance);
      }
    } catch {
      // Use the built-in presets when local storage is unavailable.
    }
    setToolSettingsLoaded(true);
  }, []);

  useEffect(() => {
    if (!toolSettingsLoaded) return;
    try {
      localStorage.setItem(toolSettingsKey, JSON.stringify(toolSettings));
    } catch {
      // Settings remain available until the page is closed.
    }
  }, [toolSettings, toolSettingsLoaded]);

  useEffect(() => {
    const ctx = toolPreview?.getContext("2d");
    if (!ctx || tool === "pan" || tool === "picker") return;
    ctx.clearRect(0, 0, 260, 76);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 260, 76);
    const mark: Mark = {
      tool,
      color,
      size,
      opacity: opacity / 100,
      ...(supportsRoundedStroke(tool) ? { curve: "rounded-v1" } : {}),
      ...(tool === "calligraphy" ? { nibAngle } : {}),
      points: Array.from(
        { length: 41 },
        (_, i) => [24 + i * 5.3, 38 + 12 * Math.sin((i * Math.PI) / 16)] as Point,
      ),
    };
    if (tool === "fill") {
      ctx.fillStyle = fillMode === "erase" ? "#b6a9d2" : color;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(130, 38, 25, 0, Math.PI * 2);
      ctx.fill();
      if (fillMode === "erase") {
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.arc(130, 38, 16, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else {
      if (tool === "eraser") {
        ctx.fillStyle = "#b6a9d2";
        ctx.fillRect(20, 19, 220, 38);
      }
      if (usesWholeStroke(mark)) smoothStroke(ctx, mark);
      else mark.points.slice(1).forEach((end, i) => segment(ctx, mark, mark.points[i], end));
    }
  }, [tool, color, size, opacity, nibAngle, fillMode, toolPreview]);

  useEffect(() => {
    let gone = false;
    const previewCanvasElement = previewCanvas.current;
    savedSnapshot.current = null;
    layerHistory.current = null;
    setReplaySnapshot(null);
    sessionRef.current = null;
    setSession(null);
    setSessionError("");
    setSessionNotice("");
    setSessionFileSaved(false);
    setSessionImporting(false);
    sessionImportToken.current = null;
    art.current = null;
    layerRenderer.reset();
    setSaveWarning("");
    setUnsaved(false);
    const ctx = canvas.current!.getContext("2d", { willReadFrequently: true })!;
    async function init() {
      try {
        const mask = new Uint8Array(PAPER * PAPER_HEIGHT);
        if (id !== "blank") {
          const img = new Image();
          img.src = "/drawing/" + id + ".webp";
          await img.decode();
          if (gone) return;
          ctx.drawImage(img, 0, 0, PAPER, PAPER_HEIGHT);
          const data = ctx.getImageData(0, 0, PAPER, PAPER_HEIGHT).data;
          for (let i = 0; i < mask.length; i++) mask[i] = Number(data[4 * i] < 192);
          art.current = img;
        }
        boundary.current = sealOutlineGaps(mask, PAPER, PAPER_HEIGHT);
        let done: Mark[] = [];
        try {
          const snapshot = readLayeredSnapshot(localStorage, storageKey);
          if (snapshot.raw !== null && !Array.isArray(JSON.parse(snapshot.raw))) {
            layerHistory.current = createLayerHistory(snapshot.drawing);
          } else done = snapshot.drawing.layers[0].marks;
          savedSnapshot.current = { key: snapshot.key, raw: snapshot.raw };
        } catch {
          setSaveWarning("تعذّر قراءة الحفظ السابق. لن يُستبدل؛ يمكنك تنزيل لوحتك الجديدة.");
        }
        history.current = { done, undone: [] };
        if (layerHistory.current) layerRenderer.render(ctx, boundary.current, layerHistory.current.present);
        else replay(ctx, boundary.current, done);
        setCounts([done.length, 0]);
        setLoad("ready");
      } catch {
        if (!gone) setLoad("error");
      }
    }
    void init();
    return () => {
      gone = true;
      sessionImportToken.current = null;
      previewFrames.cancel();
      active.current = null;
      panning.current = null;
      pendingTouch.current = null;
      touches.current.clear();
      gesture.current = null;
      zoomAnchor.current = null;
      previewCanvasElement?.getContext("2d")?.clearRect(0, 0, PAPER, PAPER_HEIGHT);
    };
  }, [id, storageKey, attempt, previewFrames, layerRenderer]);

  const redrawLayers = useCallback((draft?: Mark) => {
    const current = layerHistory.current;
    if (current && canvas.current) layerRenderer.render(canvas.current.getContext("2d")!, boundary.current, current.present, draft);
  }, [layerRenderer]);

  // Roll back transient input, never committed history. Clear ownership before
  // releasing capture because lostpointercapture may be delivered immediately.
  const cancelInput = useCallback(() => {
    const target = canvas.current;
    const drag = active.current;
    const pointerIds = new Set(touches.current.keys());
    if (drag) pointerIds.add(drag.pointer);
    if (panning.current) pointerIds.add(panning.current.pointer);
    active.current = null;
    panning.current = null;
    pendingTouch.current = null;
    touches.current.clear();
    gesture.current = null;
    zoomAnchor.current = null;
    previewFrames.cancel();
    previewCanvas.current?.getContext("2d")?.clearRect(0, 0, PAPER, PAPER_HEIGHT);
    if (drag && target) {
      if (layerHistory.current) redrawLayers();
      else replay(target.getContext("2d")!, boundary.current, history.current.done);
    }
    for (const pointer of pointerIds) {
      if (target?.hasPointerCapture(pointer)) target.releasePointerCapture(pointer);
    }
  }, [previewFrames, redrawLayers]);

  useEffect(() => {
    const onVisibility = () => { if (document.hidden) cancelInput(); };
    window.addEventListener("blur", cancelInput);
    window.addEventListener("pagehide", cancelInput);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", cancelInput);
      window.removeEventListener("pagehide", cancelInput);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [cancelInput]);

  const captureSessionEdit = useCallback((stroke?: StrokeTiming) => {
    const current = sessionRef.current;
    if (!current || current.stopped) return;
    try {
      const next = recordSessionFrame(current, layerHistory.current?.present ?? history.current.done, performance.now(), stroke);
      sessionRef.current = next;
      setSession(next);
    } catch {
      sessionRef.current = stopSessionTimeline(current, performance.now());
      setSession(sessionRef.current);
      setSessionError("توقف التسجيل؛ الرسم الأصلي لم يتغير.");
    }
  }, []);
  useEffect(() => {
    if (!recording) return;
    const current = sessionRef.current;
    if (!current) return;
    const timer = window.setTimeout(() => {
      if (!sessionRef.current || sessionRef.current.stopped) return;
      const next = stopSessionTimeline(sessionRef.current, Math.max(performance.now(), current.startedAt + SESSION_LIMITS.durationMs));
      sessionRef.current = next;
      setSession(next);
    }, Math.max(0, current.startedAt + SESSION_LIMITS.durationMs - performance.now()));
    return () => window.clearTimeout(timer);
  }, [recording]);
  const save = useCallback(() => {
    const { done, undone } = history.current;
    const layers = layerHistory.current;
    setCounts(layers ? [layers.past.length, layers.future.length] : [done.length, undone.length]);
    try {
      const snapshot = savedSnapshot.current;
      if (!snapshot || snapshot.key !== storageKey) {
        setSaveWarning("الحفظ السابق غير متاح للقراءة. نزّل لوحتك قبل إعادة فتحها.");
        setUnsaved(true);
        return;
      }
      snapshot.raw = layers
        ? persistLayeredDrawing(localStorage, storageKey, snapshot.raw, layers.present)
        : persistDrawing(localStorage, storageKey, snapshot.raw, done);
      setSaveWarning("");
      setUnsaved(false);
      setMessage("");
    } catch (error) {
      setUnsaved(true);
      setSaveWarning(
        error instanceof DrawingStorageConflict
          ? "تغيّرت النسخة المحفوظة في نافذة أخرى. نزّل رسمك الحالي قبل إعادة فتح اللوحة."
          : "تعذّر حفظ التغييرات على الجهاز. نزّل لوحتك للاحتفاظ بها.",
      );
      return;
    }
    try {
      const lastSaved = localStorage.getItem(lastSavedDrawingKey);
      if (layers ? savedSnapshot.current?.raw != null : hasPaintAfterClear(done)) {
        if (lastSaved !== id) localStorage.setItem(lastSavedDrawingKey, id);
      } else if (lastSaved === id) localStorage.removeItem(lastSavedDrawingKey);
    } catch {
      // A full device may still save the drawing without the resume shortcut.
    }
  }, [id, storageKey]);
  function changeLayer(command: LayerCommand) {
    if (active.current || pendingTouch.current || load !== "ready") return;
    const current = layerHistory.current;
    const flat = history.current;
    const base = current ?? {
      present: fromFlatHistory(flat.done),
      past: Array.from({ length: Math.min(flat.done.length, MAX_LAYER_HISTORY) }, (_, i) =>
        fromFlatHistory(flat.done.slice(0, Math.max(0, flat.done.length - MAX_LAYER_HISTORY) + i))),
      future: flat.undone.slice().reverse().slice(0, MAX_LAYER_HISTORY).map((_, i, all) => fromFlatHistory([...flat.done, ...all.slice(0, i + 1)])),
    };
    const next = command.type === "select" ? selectHistoryLayer(base, command.id) : commitLayerHistory(base, applyLayerCommand(base.present, command));
    if (next === base) return;
    layerHistory.current = next;
    redrawLayers();
    if (command.type !== "select") captureSessionEdit();
    save();
  }
  function record(mark: Mark, stroke?: StrokeTiming) {
    if (layerHistory.current) {
      const current = layerHistory.current;
      layerHistory.current = commitLayerHistory(current, appendLayerMark(current.present, mark));
      redrawLayers();
    } else {
      history.current.done.push(mark);
      history.current.undone = [];
    }
    captureSessionEdit(stroke);
    save();
    if (mark.tool !== "eraser" && mark.tool !== "clear" && mark.fillMode !== "erase") {
      setRecentColors((previous) => {
        const next = rememberColor(previous, mark.color);
        try {
          localStorage.setItem(recentColorsKey, JSON.stringify(next));
        } catch {
          // Keep recently used colors available in this session.
        }
        return next;
      });
    }
  }
  function beginInput(e: PointerEvent<HTMLCanvasElement>, at: Point) {
    const now = Date.now();
    if (e.pointerType === "pen") lastPenAt.current = now;
    const selected: DeskTool = isStylusEraser(e) ? "eraser" : tool;
    if (ignoreTouch(e.pointerType, penOnly, lastPenAt.current, now, selected === "pan")) return;
    if (selected === "pan") {
      const view = viewport.current!;
      panning.current = {
        pointer: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        left: view.scrollLeft,
        top: view.scrollTop,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (selected === "picker") {
      const pixels = e.currentTarget.getContext("2d")!.getImageData(at[0], at[1], 1, 1).data;
      if (pixels[3] < 8) {
        setMessage("المس لونًا رسمته على الورقة لالتقاطه.");
      } else {
        const hex = [0, 1, 2]
          .map((i) =>
            Math.round(255 - ((255 - pixels[i]) * pixels[3]) / 255)
              .toString(16)
              .padStart(2, "0"),
          )
          .join("");
        setColor("#" + hex);
        setTool(lastPaintTool.current);
        setMessage("التقطت اللون من لوحتك.");
      }
      return;
    }
    const currentLayers = layerHistory.current?.present;
    const selectedLayer = currentLayers?.layers.find(layer => layer.id === currentLayers.activeLayerId);
    if (selectedLayer && (!selectedLayer.visible || selectedLayer.locked)) {
      setMessage(selectedLayer.locked ? "الطبقة المحددة مقفلة. افتح قفلها أولًا." : "الطبقة المحددة مخفية. أظهرها أولًا.");
      return;
    }
    const mark: Mark = {
      tool: selected,
      color,
      size: selected === "eraser" ? toolSettings.eraser.size : size,
      opacity: selected === "eraser" ? 1 : opacity / 100,
      points: [at],
      ...(selected === "fill" ? { tolerance: fillTolerance, fillMode } : {}),
      ...(supportsRoundedStroke(selected) ? { curve: "rounded-v1" } : {}),
      ...(selected === "calligraphy" ? { nibAngle } : {}),
      ...(e.pointerType === "pen" ? { pressures: [stylusSamplePressure(e.pressure, 0.5)] } : {}),
    };
    const ctx = e.currentTarget.getContext("2d")!;
    if (selected === "fill") {
      if (currentLayers) {
        const scratch = document.createElement("canvas");
        scratch.width = PAPER; scratch.height = PAPER_HEIGHT;
        const isolated = scratch.getContext("2d", { willReadFrequently: true })!;
        replay(isolated, boundary.current, currentLayers.layers.find(layer => layer.id === currentLayers.activeLayerId)!.marks);
        if (fillArea(isolated, boundary.current, mark)) record(mark);
      } else if (fillArea(ctx, boundary.current, mark)) record(mark);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const session = sessionRef.current;
    const timing = session && !session.stopped ? {
      sessionStartedAt: session.startedAt,
      layerId: currentLayers?.activeLayerId ?? "base",
      sampleTimes: [Math.max(session.durationMs, Math.min(performance.now(), e.timeStamp) - session.startedAt)],
    } : undefined;
    active.current = { pointer: e.pointerId, mark, timing };
    if (currentLayers) redrawLayers(mark);
    else if (usesWholeStroke(mark)) {
      smoothStroke(previewCanvas.current!.getContext("2d")!, mark);
    } else segment(ctx, mark, at, at, mark.pressures?.[0] ?? 1);
  }
  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (load !== "ready" || (e.button !== 0 && !isStylusEraser(e))) return;
    const at = paperPoint(e, e.currentTarget.getBoundingClientRect());
    if (!at) return;
    if (e.pointerType !== "touch") {
      if (e.pointerType === "pen" && e.isPrimary) {
        lastPenAt.current = Date.now();
        // A palm may contact the paper before the stylus. The pen must
        // take priority over any uncommitted touch mark or touch gesture.
        if (touches.current.size) cancelInput();
      }
      if (active.current || panning.current) return;
      if (e.isPrimary) beginInput(e, at);
      return;
    }
    if ((active.current && !touches.current.has(active.current.pointer)) ||
        (panning.current && !touches.current.has(panning.current.pointer))) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (touches.current.size === 1) {
      pendingTouch.current = { pointer: e.pointerId, at };
    } else if (touches.current.size === 2 && !gesture.current) {
      if (active.current) {
        previewFrames.cancel();
        if (layerHistory.current) redrawLayers();
        else replay(e.currentTarget.getContext("2d")!, boundary.current, history.current.done);
        previewCanvas.current!.getContext("2d")!.clearRect(0, 0, PAPER, PAPER_HEIGHT);
        active.current = null;
      }
      panning.current = null;
      pendingTouch.current = null;
      const [a, b] = [...touches.current.values()];
      gesture.current = {
        distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        zoom,
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    }
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "pen") lastPenAt.current = Date.now();
    if (e.pointerType === "touch" && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pinch = gesture.current;
      if (pinch) {
        if (touches.current.size !== 2) return;
        const [a, b] = [...touches.current.values()];
        const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const view = viewport.current!;
        view.scrollLeft += pinch.center.x - center.x;
        view.scrollTop += pinch.center.y - center.y;
        pinch.center = center;
        const box = paper.current!.getBoundingClientRect();
        zoomAnchor.current = {
          x: (center.x - box.left) / box.width,
          y: (center.y - box.top) / box.height,
          clientX: center.x,
          clientY: center.y,
        };
        const nextZoom = Math.max(
          1,
          Math.min(3, (pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.distance),
        );
        if (nextZoom === zoom) zoomAnchor.current = null;
        else setZoom(nextZoom);
        return;
      }
      if (pendingTouch.current?.pointer === e.pointerId) {
        const at = pendingTouch.current.at;
        pendingTouch.current = null;
        beginInput(e, at);
      }
    }
    const pan = panning.current;
    if (pan?.pointer === e.pointerId) {
      const view = viewport.current!;
      view.scrollLeft = pan.left + pan.x - e.clientX;
      view.scrollTop = pan.top + pan.y - e.clientY;
      return;
    }
    const drag = active.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    // Fast stylus moves may contain several positions in one pointermove.
    // Include the dispatched event so the final position is never skipped.
    const coalesced = e.type === "pointermove" ? e.nativeEvent.getCoalescedEvents?.() : undefined;
    const box = e.currentTarget.getBoundingClientRect();
    let changed = false;
    let pointLimitReached = false;
    visitPointerSamples(coalesced, e.nativeEvent, sample => {
      if (pointLimitReached) return;
      const at = paperPoint(sample, box);
      if (!at) return;
      const prev = drag.mark.points[drag.mark.points.length - 1];
      if (prev[0] === at[0] && prev[1] === at[1]) return;
      if (drag.mark.points.length >= 20000) { pointLimitReached = true; return; }
      drag.mark.points.push(at);
      if (drag.timing) {
        const times = drag.timing.sampleTimes;
        const atMs = Math.min(performance.now(), sample.timeStamp) - drag.timing.sessionStartedAt;
        times.push(Math.max(times[times.length - 1], atMs));
      }
      let pressure = 1;
      if (drag.mark.pressures) {
        const previous = drag.mark.pressures[drag.mark.pressures.length - 1];
        const current = stylusSamplePressure(sample.pressure, previous, e.type === "pointerup");
        drag.mark.pressures.push(current);
        pressure = (previous + current) / 2;
      }
      if (!layerHistory.current && !usesWholeStroke(drag.mark)) {
        segment(e.currentTarget.getContext("2d")!, drag.mark, prev, at, pressure);
      }
      changed = true;
    });
    if (!changed) return;
    if (layerHistory.current) {
      previewFrames.schedule(() => { if (active.current === drag) redrawLayers(drag.mark); });
    } else if (usesWholeStroke(drag.mark)) {
      previewFrames.schedule(() => {
        if (active.current !== drag) return;
        const preview = previewCanvas.current?.getContext("2d");
        if (!preview) return;
        preview.clearRect(0, 0, PAPER, PAPER_HEIGHT);
        smoothStroke(preview, drag.mark);
      });
    }
  }
  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "pen") lastPenAt.current = Date.now();
    if (e.pointerType === "touch") {
      if (pendingTouch.current?.pointer === e.pointerId) {
        if (e.type === "pointerup") beginInput(e, pendingTouch.current.at);
        pendingTouch.current = null;
      }
      touches.current.delete(e.pointerId);
      if (gesture.current) {
        if (touches.current.size === 0) gesture.current = null;
        return;
      }
    }
    if (panning.current?.pointer === e.pointerId) {
      if (e.type === "pointerup") move(e);
      panning.current = null;
      return;
    }
    const drag = active.current;
    if (!drag || drag.pointer !== e.pointerId) return;
    if (e.type !== "pointerup") {
      cancelInput();
      return;
    }
    move(e);
    if (layerHistory.current) previewFrames.cancel();
    else if (usesWholeStroke(drag.mark)) {
      // The preview is transient. Commit with the same renderer used by redo,
      // reload and playback; copying a premultiplied preview surface can round
      // antialiased pixels differently on some browser engines.
      previewFrames.cancel();
      applyMark(e.currentTarget.getContext("2d")!, boundary.current, drag.mark);
      previewCanvas.current!.getContext("2d")!.clearRect(0, 0, PAPER, PAPER_HEIGHT);
    }
    active.current = null;
    const current = sessionRef.current;
    record(drag.mark, drag.timing && current && current.startedAt === drag.timing.sessionStartedAt
      ? { layerId: drag.timing.layerId, sampleTimes: drag.timing.sampleTimes } : undefined);
  }
  function clearArtwork() {
    if (active.current || pendingTouch.current || !canClear) return;
    if (!layerHistory.current) canvas.current!.getContext("2d")!.clearRect(0, 0, PAPER, PAPER_HEIGHT);
    record({ tool: "clear", color: "#ffffff", size: 1, points: [[0, 0]] });
    setConfirmClear(false);
    setMessage(layerHistory.current ? "مُسحت ألوان الطبقة. يمكنك التراجع لاستعادتها." : "مُسحت الألوان. يمكنك التراجع لاستعادتها.");
  }
  const step = useCallback(
    (back: boolean) => {
      if (active.current || pendingTouch.current) return;
      if (layerHistory.current) {
        const next = stepLayerHistory(layerHistory.current, back);
        if (next === layerHistory.current) return;
        layerHistory.current = next;
        redrawLayers();
        captureSessionEdit();
        save();
        return;
      }
      const { done, undone } = history.current;
      const mark = (back ? done : undone).pop();
      if (!mark) return;
      (back ? undone : done).push(mark);
      const ctx = canvas.current!.getContext("2d")!;
      // Undo reconstructs the canonical history. Redo can append just one
      // mark to that canvas; recording new input clears the redo stack.
      if (back) replay(ctx, boundary.current, done);
      else applyMark(ctx, boundary.current, mark);
      captureSessionEdit();
      save();
    },
    [save, redrawLayers, captureSessionEdit],
  );
  useEffect(() => {
    if (load !== "ready" || replaySnapshot) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        (!event.ctrlKey && !event.metaKey) ||
        event.altKey ||
        active.current ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable]"))
      )
        return;
      const key = event.key.toLowerCase();
      const back = key === "z" && !event.shiftKey;
      const forward = (key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey);
      if (!back && !forward) return;
      const { done, undone } = history.current;
      const layeredHistory = layerHistory.current;
      if (!(layeredHistory ? (back ? layeredHistory.past : layeredHistory.future) : (back ? done : undone)).length) return;
      event.preventDefault();
      step(back);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [load, step, replaySnapshot]);
  function beginSession() {
    if (active.current || pendingTouch.current || load !== "ready" || sessionRef.current || sessionImportToken.current) return;
    try {
      const next = startSessionTimeline(layerHistory.current?.present ?? history.current.done, performance.now());
      sessionRef.current = next;
      setSession(next);
      setSessionError("");
      setSessionNotice("");
      setSessionFileSaved(false);
    } catch {
      setSessionError("تعذّر بدء التسجيل؛ الرسمة كبيرة جدًا. يمكنك استخدام عرض مراحل الرسم.");
    }
  }
  function endSession() {
    const current = sessionRef.current;
    if (!current || current.stopped) return;
    const next = stopSessionTimeline(current, performance.now());
    sessionRef.current = next;
    setSession(next);
  }
  function saveSessionFile() {
    const current = sessionRef.current;
    if (!current?.stopped) return;
    try {
      const raw = encodeSessionFile(id, current);
      const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "كيدزي-" + id + ".kidzy-session.json";
      try { link.click(); } finally { window.setTimeout(() => URL.revokeObjectURL(url), 15000); }
      setSessionFileSaved(true);
      setSessionError("");
      setSessionNotice("تم طلب تنزيل ملف التسجيل. احتفظ به لإعادة فتحه لاحقًا.");
    } catch {
      setSessionError("تعذّر إنشاء ملف التسجيل أو تجاوز حجمه الحد. يمكنك تصدير الفيديو بدلًا منه.");
    }
  }
  async function importSessionFile(file: File) {
    if (sessionRef.current || sessionImportToken.current || load !== "ready") return;
    const token = {};
    sessionImportToken.current = token;
    setSessionImporting(true);
    setSessionError("");
    setSessionNotice("");
    try {
      if (file.size > MAX_SESSION_FILE_BYTES) throw new Error("File too large");
      const imported = decodeSessionFile(await file.text(), id);
      if (sessionImportToken.current !== token || sessionRef.current) return;
      sessionRef.current = imported;
      setSession(imported);
      setSessionFileSaved(true);
      setSessionNotice("تم فتح التسجيل للعرض فقط؛ لم تتغير الرسمة الحالية.");
    } catch {
      if (sessionImportToken.current === token) setSessionError("تعذّر فتح التسجيل. تأكد من توافقه مع الورقة وألا يتجاوز حدود الحجم والتعقيد (10 ميبي بايت و250 ألف نقطة).");
    } finally {
      if (sessionImportToken.current === token) {
        sessionImportToken.current = null;
        setSessionImporting(false);
      }
    }
  }
  function viewSession() {
    const current = sessionRef.current;
    if (!current?.stopped || current.frames.length < 2 || active.current || pendingTouch.current) return;
    returnFocus.current = sessionReplayTrigger.current;
    setReplaySnapshot(createSessionPlayback(current));
  }
  function openReplay() {
    if (active.current || pendingTouch.current || load !== "ready" || recording) return;
    const record = layerHistory.current?.present ?? history.current.done;
    const snapshot = createArtworkReplay(record);
    if (!snapshot.total) { setMessage("أضف بعض الخطوط الظاهرة أولًا لتشغيل مراحل الرسم."); return; }
    returnFocus.current = replayTrigger.current;
    setReplaySnapshot(snapshot);
  }
  function composed() {
    if (layerHistory.current) return composeLayeredArtwork(layerHistory.current.present, boundary.current, art.current);
    return composeArtwork(
      canvas.current!,
      boundary.current,
      history.current.done,
      active.current !== null,
      art.current,
    );
  }
  function download() {
    const output = composed();
    output.toBlob((blob) => {
      if (!blob) {
        setMessage("تعذّر تنزيل اللوحة. حاول مرة أخرى.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "كيدزي - " + title + ".png";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    }, "image/png");
  }
  async function downloadPdf() {
    try {
      const snapshot = composed();
      const { jsPDF } = await import("jspdf");
      const document = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      document.addImage(snapshot.toDataURL("image/png"), "PNG", 0, 8, 210, 280);
      document.save("كيدزي - " + title + ".pdf");
    } catch {
      setMessage("تعذّر إنشاء ملف PDF. يمكنك تنزيل اللوحة كصورة.");
    }
  }

  return (
    <section aria-label={title} className="desk">
      <div className="desk-heading">
        <h1>{title}</h1>
        <div className="desk-heading-actions">
          <div className="desk-zoom" role="group" aria-label="تكبير الورقة">
            <button
              type="button"
              aria-label="تصغير"
              disabled={zoom === 1}
              onClick={() => setZoom((z) => Math.max(1, z - 0.5))}
            >
              <ZoomOut size={18} />
            </button>
            <span>{Math.round(zoom * 100)}٪</span>
            <button
              type="button"
              aria-label="تكبير"
              disabled={zoom === 3}
              onClick={() => setZoom((z) => Math.min(3, z + 0.5))}
            >
              <ZoomIn size={18} />
            </button>
          </div>
          <button type="button" ref={replayTrigger} className="desk-download" disabled={load !== "ready" || recording} onClick={openReplay} aria-label="عرض مراحل الرسم">
            <Film size={18} /> مراحل الرسم
          </button>
          <button className="desk-download" disabled={load !== "ready"} onClick={download}>
            <Download size={18} /> صورة PNG
          </button>
          <button
            className="desk-download desk-pdf"
            disabled={load !== "ready"}
            onClick={() => void downloadPdf()}
          >
            <FileDown size={18} /> PDF للطباعة
          </button>
        </div>
      </div>
      <Dialog open={replaySnapshot !== null} onOpenChange={open => { if (!open) setReplaySnapshot(null); }}>
        <DialogContent className="desk-replay-dialog" onCloseAutoFocus={event => { event.preventDefault(); (returnFocus.current ?? replayTrigger.current)?.focus(); }}>
          {replaySnapshot && <ArtworkReplayPlayer replay={replaySnapshot} outline={boundary.current} art={art.current} onClose={() => setReplaySnapshot(null)} />}
        </DialogContent>
      </Dialog>
      <div className="rack-shell">
        <PenRack tool={tool} color={color} onSelect={chooseTool} />
        <div className="rack-controls">
          <ColorPalette
            color={color}
            onColor={setColor}
            recent={recentColors}
            onPick={() => chooseTool("picker")}
          />
          <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
            <PopoverTrigger asChild>
              <button type="button" title="إعدادات الأداة" aria-label="إعدادات الأداة">
                <SlidersHorizontal size={19} />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="desk-kit desk-flyout"
              dir="rtl"
              aria-label="إعدادات الأداة"
              collisionPadding={10}
            >
              <div className="flyout-title">
                <strong>إعدادات الأداة</strong>
                <button
                  type="button"
                  aria-label="إغلاق الإعدادات"
                  onClick={() => setSettingsOpen(false)}
                >
                  <X size={18} />
                </button>
              </div>
              {tool === "fill" && (
                <fieldset>
                  <legend>طريقة تعبئة المساحة</legend>
                  <div
                    className="desk-fill-options desk-fill-modes"
                    role="group"
                    aria-label="تلوين المساحة أو إزالة لونها"
                  >
                    <button
                      type="button"
                      aria-pressed={fillMode === "paint"}
                      onClick={() => setFillMode("paint")}
                    >
                      لون المساحة
                    </button>
                    <button
                      type="button"
                      aria-pressed={fillMode === "erase"}
                      onClick={() => setFillMode("erase")}
                    >
                      امسح لونها
                    </button>
                  </div>
                  <span className="desk-subtitle">انتشار التعبئة</span>
                  <div
                    className="desk-fill-options"
                    role="group"
                    aria-label="اتساع التعبئة داخل الرسمة"
                  >
                    {fillOptions.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={fillTolerance === option.value}
                        onClick={() => {
                          setFillTolerance(option.value);
                          try {
                            localStorage.setItem(fillToleranceKey, String(option.value));
                          } catch {
                            // Keep the choice for this session.
                          }
                        }}
                      >
                        {option.name}
                      </button>
                    ))}
                  </div>
                  <p className="desk-tool-hint">
                    {fillMode === "erase"
                      ? "المس داخل المساحة الملونة لإزالة لونها. يمكنك التراجع دائمًا."
                      : "إذا بقيت نقاط صغيرة غير ملونة، جرّب «واسع». حدود الرسمة تظل محمية."}
                  </p>
                </fieldset>
              )}
              <button
                className="desk-pen-mode"
                type="button"
                aria-pressed={penOnly}
                onClick={() => {
                  const next = !penOnly;
                  setPenOnly(next);
                  try {
                    localStorage.setItem(penOnlyKey, String(next));
                  } catch {
                    // Continue without device storage.
                  }
                }}
              >
                <PenLine size={20} />
                <span>
                  <strong>الرسم بالقلم الإلكتروني فقط</strong>
                  <small>عند تفعيله، يمكنك تحريك الورقة بإصبعك من أداة التحريك.</small>
                </span>
              </button>
              {tool !== "fill" && tool !== "pan" && tool !== "picker" && (
                <fieldset>
                  <legend>سُمك الأداة: {size}</legend>
                  <div className="desk-widths">
                    {widths.map((w) => (
                      <button
                        key={w.value}
                        aria-pressed={size === w.value}
                        onClick={() => updateToolSetting({ size: w.value })}
                      >
                        <i style={{ width: 5 + w.value / 4, height: 5 + w.value / 4 }} />
                        {w.name}
                      </button>
                    ))}
                  </div>
                  <input
                    className="desk-range"
                    type="range"
                    min="2"
                    max="80"
                    step="1"
                    value={size}
                    aria-label="سُمك القلم أو الفرشاة"
                    onChange={(e) => updateToolSetting({ size: Number(e.target.value) })}
                  />
                  <button
                    className="desk-reset-tool"
                    type="button"
                    onClick={() => updateToolSetting(DEFAULT_TOOL_SETTINGS[tool as PaintTool])}
                  >
                    استعادة إعدادات هذه الأداة
                  </button>
                </fieldset>
              )}
              {tool !== "fill" && tool !== "eraser" && tool !== "pan" && tool !== "picker" && (
                <fieldset>
                  <legend>عتامة الفرشاة: {opacity}٪</legend>
                  <input
                    className="desk-range"
                    type="range"
                    min="10"
                    max="100"
                    step="5"
                    value={opacity}
                    aria-label="عتامة الفرشاة"
                    onChange={(e) => updateToolSetting({ opacity: Number(e.target.value) })}
                  />
                </fieldset>
              )}
              {tool === "calligraphy" && (
                <fieldset>
                  <legend>زاوية سن القلم: {nibAngle}°</legend>
                  <input
                    className="desk-range"
                    type="range"
                    min="0"
                    max="90"
                    step="1"
                    value={nibAngle}
                    aria-label="زاوية سن قلم الخط العربي"
                    onChange={(e) => updateToolSetting({ nibAngle: Number(e.target.value) })}
                  />
                </fieldset>
              )}
              {tool !== "pan" && tool !== "picker" && (
                <fieldset className="desk-tool-sample">
                  <legend>معاينة الأداة</legend>
                  <canvas
                    ref={setToolPreview}
                    width={260}
                    height={76}
                    aria-label="شكل القلم أو الفرشاة باللون والسُمك الحاليين"
                  />
                </fieldset>
              )}
            </PopoverContent>
          </Popover>
          <Popover open={layersOpen} onOpenChange={setLayersOpen}>
            <PopoverTrigger asChild>
              <button type="button" aria-label="الطبقات" title="الطبقات" disabled={load !== "ready"}><Layers size={19} /></button>
            </PopoverTrigger>
            <PopoverContent className="desk-kit desk-flyout" collisionPadding={10} dir="rtl">
              <LayerPanel drawing={layered ?? fromFlatHistory(history.current.done)} onCommand={changeLayer} disabled={load !== "ready"} />
              <button type="button" aria-label="إغلاق الطبقات" onClick={() => setLayersOpen(false)}>إغلاق</button>
            </PopoverContent>
          </Popover>
          <button
            type="button"
            title="تعبئة"
            aria-label="تعبئة"
            aria-pressed={tool === "fill"}
            onClick={() => {
              chooseTool("fill");
              setSettingsOpen(true);
            }}
          >
            <PaintBucket size={19} />
          </button>
          <button
            type="button"
            title="قطّارة"
            aria-label="قطّارة"
            aria-pressed={tool === "picker"}
            onClick={() => chooseTool("picker")}
          >
            <Pipette size={19} />
          </button>
          <button
            type="button"
            title="تحريك"
            aria-label="تحريك"
            aria-pressed={tool === "pan"}
            onClick={() => chooseTool("pan")}
          >
            <Hand size={19} />
          </button>
          <button
            type="button"
            title="تراجع (Ctrl/⌘ + Z)"
            aria-label="تراجع"
            disabled={!counts[0]}
            onClick={() => step(true)}
          >
            <Undo2 size={19} />
          </button>
          <button
            type="button"
            title="إعادة (Ctrl/⌘ + Shift + Z أو Ctrl + Y)"
            aria-label="إعادة"
            disabled={!counts[1]}
            onClick={() => step(false)}
          >
            <Redo2 size={19} />
          </button>
        </div>
      </div>
      <p className="desk-touch-tip">بإصبعين يمكنك تكبير الورقة وتحريكها</p>
      <div className="desk-mat" ref={viewport}>
        <div
          ref={paper}
          className="desk-paper"
          style={{ width: `min(${zoom * 100}%, calc(${zoom} * var(--desk-paper-fit, 60dvh)))`, maxWidth: "none" }}
        >
          <canvas
            ref={canvas}
            width={PAPER}
            height={PAPER_HEIGHT}
            aria-label={"ورقة الرسم • " + title}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={finish}
            onPointerCancel={finish}
            onLostPointerCapture={finish}
          />
          <canvas
            ref={previewCanvas}
            width={PAPER}
            height={PAPER_HEIGHT}
            className="desk-preview"
            aria-hidden="true"
          />
          {id !== "blank" && <img src={"/drawing/" + id + ".webp"} alt="" draggable={false} />}
          {load !== "ready" && (
            <div className="desk-loading" role="status">
              {load === "loading" ? (
                "نجهّز ورقتك…"
              ) : (
                <button
                  onClick={() => {
                    setLoad("loading");
                    setAttempt((a) => a + 1);
                  }}
                >
                  تعذّر فتح الرسمة. حاول مجددًا
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="rack-foot">
        <div className="desk-session" role="group" aria-label="تسجيل جلسة الرسم">
          {!session ? <>
            <button type="button" disabled={load !== "ready" || sessionImporting} onClick={beginSession}><Circle size={17} /> بدء تسجيل الرسم</button>
            <button type="button" disabled={load !== "ready" || sessionImporting} onClick={() => sessionInput.current?.click()}>استيراد تسجيل</button>
            <input ref={sessionInput} type="file" accept=".json,application/json" aria-label="ملف تسجيل الرسم" hidden
              onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importSessionFile(file); }} />
          </> : recording ? (
            <><button type="button" onClick={endSession}><Square size={17} /> إيقاف التسجيل</button><span role="status">جارٍ تسجيل التعديلات · {session.frames.length - 1} تعديل</span></>
          ) : (
            <><button type="button" ref={sessionReplayTrigger} disabled={session.frames.length < 2} onClick={viewSession}>مشاهدة التسجيل</button>
            <button type="button" onClick={saveSessionFile}>حفظ ملف التسجيل</button>
            <button type="button" onClick={() => { if (window.confirm("حذف تسجيل الجلسة من الذاكرة؟ لن تتغير الرسمة.")) { sessionRef.current = null; setSession(null); setSessionError(""); setSessionNotice(""); setSessionFileSaved(false); } }}>حذف التسجيل</button>
            <span role="status">{session.stopped === "manual" ? "انتهى التسجيل." : "توقف التسجيل تلقائيًا عند بلوغ الحد."} {session.frames.length - 1} تعديل</span></>
          )}
          <small>التسجيل مؤقت لهذه الصفحة؛ احفظ ملف التسجيل أو الفيديو قبل المغادرة. الحد 5 دقائق أو 299 تعديلًا أو بلوغ حد تعقيد الرسم.</small>
          {sessionNotice && <p role="status">{sessionNotice}</p>}
          {sessionError && <p role="alert">{sessionError}</p>}
        </div>
        <div className="desk-clear">
          {confirmClear ? (
            <div role="group" aria-label="تأكيد مسح اللوحة">
              <span>{layered ? "تمسح ألوان الطبقة المحددة؟ يمكنك التراجع بعدها." : "تمسح الألوان من هذه الورقة؟ يمكنك التراجع بعدها."}</span>
              <button type="button" onClick={clearArtwork}>
                امسح الألوان
              </button>
              <button type="button" onClick={() => setConfirmClear(false)}>
                إلغاء
              </button>
            </div>
          ) : (
            <button type="button" disabled={!canClear} onClick={() => setConfirmClear(true)}>
              <Eraser size={18} /> مسح الألوان
            </button>
          )}
        </div>
        <div className="desk-save-state">
          {saveWarning && (
            <div className="desk-save-warning" role="alert">
              <p>{saveWarning}</p>
              {unsaved && savedSnapshot.current && (
                <button type="button" onClick={save}>إعادة محاولة الحفظ</button>
              )}
            </div>
          )}
          <p className="desk-status" role="status">
            {message || (!saveWarning && load === "ready" && counts[0] > 0 ? "حُفظت رسمتك على هذا الجهاز" : "")}
          </p>
        </div>
      </div>
    </section>
  );
}
