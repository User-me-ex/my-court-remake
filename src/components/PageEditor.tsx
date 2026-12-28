import React, { useEffect, useRef, useState } from 'react';
import { Canvas, Ellipse, FabricImage, Line, Rect, StaticCanvas, Textbox, Triangle } from 'fabric';
import type { PageDoc, PageDocCanvas, PageDocOrientation, PageDocSize } from '../types';
import { storageService } from '../services/localStorageService';
import { updateExistingRecord } from '../services/updateExistingRecord';
import { createLatestAsyncQueue } from '../services/latestAsyncQueue';
import { PAGE_DOC_EXTERNAL_EVENT } from '../services/appEvents';
import { clearAssistantHandlers, setAssistantHandlers } from '../services/assistantCore';
import { BackIcon, CopyIcon, MenuIcon, PlusIcon, TrashIcon } from './Icons';
import {
  FONT_FAMILIES,
  PAGE_SIZE_OPTIONS,
  QUICK_COLORS,
  TextBox,
  createId,
  fabricObjectType,
  getPageMetrics,
  isTextBox,
} from '../services/pageEditorKit';

interface PageEditorProps {
  doc: PageDoc;
  onClose: () => void;
  onSaved: (doc: PageDoc) => void;
  embedded?: boolean;
  onOpenFiles?: () => void;
  filesOpen?: boolean;
  headerActions?: React.ReactNode;
}

interface PageMeta {
  id: string;
  background: string;
}

interface DocMeta {
  title: string;
  size: PageDocSize;
  orientation: PageDocOrientation;
  customWidth: number;
  customHeight: number;
}

const applyMetricsToCanvas = (canvas: Canvas, meta: DocMeta, zoom: number) => {
  const { widthPx, heightPx } = getPageMetrics(meta);
  canvas.setZoom(zoom);
  canvas.setDimensions({ width: Math.round(widthPx * zoom), height: Math.round(heightPx * zoom) });
  canvas.requestRenderAll();
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));

const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const objectKind = (obj: unknown): 'textbox' | 'text' | 'rect' | 'ellipse' | 'triangle' | 'line' | 'image' | 'other' => {
  if (isTextBox(obj)) return 'textbox';
  const type = fabricObjectType(obj).toLowerCase();
  if (type === 'textbox' || type === 'itext' || type === 'text') return 'text';
  if (type === 'rect') return 'rect';
  if (type === 'ellipse' || type === 'circle') return 'ellipse';
  if (type === 'triangle') return 'triangle';
  if (type === 'line' || type === 'polyline') return 'line';
  if (type === 'image') return 'image';
  return 'other';
};

const KIND_LABELS: Record<string, string> = {
  textbox: 'Text box',
  text: 'Text',
  rect: 'Rectangle',
  ellipse: 'Circle / oval',
  triangle: 'Triangle',
  line: 'Line',
  image: 'Image',
  other: 'Object',
};

const ColorField: React.FC<{ label: string; value: string; onChange: (value: string) => void; allowClear?: boolean }> = ({ label, value, onChange, allowClear }) => {
  const isNone = !value || value === 'transparent';
  const pickerValue = /^#[0-9a-fA-F]{6}$/.test(value || '') ? value : '#ffffff';
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>
      <div className="flex items-center gap-1.5">
        <input
          type="color"
          value={pickerValue}
          onChange={(e) => onChange(e.target.value)}
          title={label}
          className={`h-7 w-9 cursor-pointer rounded border border-gray-200 bg-transparent p-0.5 dark:border-slate-700 ${isNone ? 'opacity-40' : ''}`}
        />
        {allowClear && (
          <button
            type="button"
            onClick={() => onChange(isNone ? '#ffffff' : 'transparent')}
            className="rounded-md border border-gray-200 px-1.5 py-1 text-[10px] font-semibold text-gray-500 hover:text-red-500 dark:border-slate-700"
          >
            {isNone ? 'Set' : 'None'}
          </button>
        )}
        <span className="w-14 text-right text-[10px] uppercase text-gray-400">{isNone ? 'none' : value}</span>
      </div>
    </div>
  );
};

const NumberField: React.FC<{ label: string; value: number; min?: number; max?: number; step?: number; suffix?: string; onChange: (value: number) => void }> = ({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
}) => (
  <label className="flex items-center justify-between gap-2">
    <span className="text-xs text-gray-500 dark:text-gray-400">{label}</span>
    <span className="flex items-center gap-1">
      <input
        type="number"
        value={Math.round(value * 100) / 100}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const raw = e.target.value;
          const num = Number(raw);
          if (raw === '' || !Number.isFinite(num)) return;
          let next = num;
          if (min !== undefined) next = Math.max(min, next);
          if (max !== undefined) next = Math.min(max, next);
          onChange(next);
        }}
        className="w-20 rounded-lg border border-gray-200 bg-white px-2 py-1 text-right text-xs focus:outline-none focus:ring-2 focus:ring-primary-500 dark:border-slate-700 dark:bg-slate-900"
      />
      {suffix && <span className="w-5 text-[10px] text-gray-400">{suffix}</span>}
    </span>
  </label>
);

const toolbarBtn =
  'inline-flex items-center gap-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-40';
const selectCls =
  'rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500';

export const PageEditor: React.FC<PageEditorProps> = ({
  doc,
  onClose,
  onSaved,
  embedded = false,
  onOpenFiles,
  filesOpen = false,
  headerActions,
}) => {
  const [meta, setMeta] = useState<DocMeta>({
    title: doc.title,
    size: doc.size,
    orientation: doc.orientation,
    customWidth: doc.customWidth,
    customHeight: doc.customHeight,
  });
  const metaRef = useRef(meta);
  const [pages, setPages] = useState<PageMeta[]>(() => doc.pages.map((page) => ({ id: page.id, background: page.background })));
  const pagesRef = useRef(pages);
  const contentsRef = useRef<Map<string, PageDocCanvas | null>>(new Map(doc.pages.map((page) => [page.id, page.content || null])));
  const [activePageId, setActivePageId] = useState(doc.pages[0]?.id || '');
  const activePageIdRef = useRef(activePageId);
  const requestedPageIdRef = useRef(activePageId);
  const [zoom, setZoom] = useState(0.85);
  const zoomRef = useRef(zoom);
  const [pagesOpen, setPagesOpen] = useState(true);
  const [, forceSelection] = useState(0);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [exporting, setExporting] = useState<string | null>(null);
  const canvasRef = useRef<Canvas | null>(null);
  const pageLoadQueueRef = useRef(createLatestAsyncQueue());
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const saveNowRef = useRef<() => void>(() => {});
  const scheduleSaveRef = useRef<() => void>(() => {});
  const loadCanvasPageRef = useRef<(pageId: string, flushCurrent?: boolean) => Promise<void>>(async () => {});
  const fitToScreenRef = useRef<(apply?: boolean) => void>(() => {});
  const addPageRef = useRef<() => Promise<void>>(async () => {});
  const deleteSelectedRef = useRef<() => void>(() => {});
  const duplicateSelectedRef = useRef<() => Promise<void>>(async () => {});

  const flushActivePage = () => {
    const canvas = canvasRef.current;
    const id = activePageIdRef.current;
    if (!canvas || !id || loadingRef.current) return;
    contentsRef.current.set(id, canvas.toJSON() as unknown as PageDocCanvas);
  };

  const scheduleSave = () => {
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => saveNowRef.current(), 600);
  };
  scheduleSaveRef.current = scheduleSave;

  const persistCurrentDoc = (): PageDoc | null => {
    if (!loadingRef.current) flushActivePage();
    return updateExistingRecord(
      () => storageService.getPageDocument(doc.id),
      (current): PageDoc => ({
        ...current,
        title: metaRef.current.title.trim() || 'Untitled document',
        size: metaRef.current.size,
        orientation: metaRef.current.orientation,
        customWidth: metaRef.current.customWidth,
        customHeight: metaRef.current.customHeight,
        pages: pagesRef.current.map((page) => ({
          id: page.id,
          background: page.background,
          content: contentsRef.current.get(page.id) || null,
        })),
        lastModified: Date.now(),
      }),
      (next) => storageService.savePageDocument(next)
    );
  };

  const saveNow = () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const built = persistCurrentDoc();
    if (!built) return;
    onSaved(built);
    setSaveStatus('saved');
  };
  saveNowRef.current = saveNow;

  const loadCanvasPage = (pageId: string, flushCurrent = true) => {
    requestedPageIdRef.current = pageId;
    return pageLoadQueueRef.current(async (isCurrent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const page = pagesRef.current.find((item) => item.id === pageId);
      let stagingCanvas: StaticCanvas | null = null;
      try {
        const content = contentsRef.current.get(pageId) || null;
        const objects = content && Array.isArray(content.objects) ? content.objects : [];
        if (content && objects.length > 0) {
          stagingCanvas = new StaticCanvas(document.createElement('canvas'));
          await stagingCanvas.loadFromJSON(content as any);
          if (!isCurrent() || canvasRef.current !== canvas) return;
        }
        if (!isCurrent() || canvasRef.current !== canvas) return;
        if (flushCurrent) flushActivePage();
        loadingRef.current = true;
        if (stagingCanvas) {
          const nextObjects = [...stagingCanvas.getObjects()];
          stagingCanvas.remove(...nextObjects);
          canvas.clear();
          canvas.add(...nextObjects);
        } else {
          canvas.clear();
        }
        canvas.backgroundColor = page?.background || '#ffffff';
        applyMetricsToCanvas(canvas, metaRef.current, zoomRef.current);
        canvas.getObjects().forEach((obj) => {
          const type = fabricObjectType(obj).toLowerCase();
          if (type === 'line' || type === 'polyline') obj.set('padding', 12);
          obj.setCoords();
        });
        canvas.requestRenderAll();
        activePageIdRef.current = pageId;
        setActivePageId(pageId);
      } catch (error) {
        if (!isCurrent() || canvasRef.current !== canvas) return;
        console.error('Could not load page', error);
        if (flushCurrent) flushActivePage();
        loadingRef.current = true;
        canvas.clear();
        canvas.backgroundColor = page?.background || '#ffffff';
        applyMetricsToCanvas(canvas, metaRef.current, zoomRef.current);
        activePageIdRef.current = pageId;
        setActivePageId(pageId);
      } finally {
        if (stagingCanvas) {
          try {
            await stagingCanvas.dispose();
          } catch (error) {
            console.error('Could not dispose temporary page canvas', error);
          }
        }
        if (isCurrent() && canvasRef.current === canvas) {
          loadingRef.current = false;
          forceSelection((t) => t + 1);
        }
      }
    });
  };
  loadCanvasPageRef.current = loadCanvasPage;

  const fitToScreen = (apply = true) => {
    const stage = stageRef.current;
    const available = stage ? stage.clientWidth - 96 : 900;
    const { widthPx } = getPageMetrics(metaRef.current);
    const next = Math.max(0.25, Math.min(1.5, Number((available / widthPx).toFixed(2))) || 0.85);
    zoomRef.current = next;
    setZoom(next);
    if (apply && canvasRef.current) applyMetricsToCanvas(canvasRef.current, metaRef.current, next);
  };
  fitToScreenRef.current = fitToScreen;

  const addPage = async () => {
    flushActivePage();
    const page: PageMeta = { id: createId('page'), background: '#ffffff' };
    const next = [...pagesRef.current, page];
    pagesRef.current = next;
    setPages(next);
    await loadCanvasPage(page.id);
    scheduleSave();
  };
  addPageRef.current = addPage;

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;
    let cancelled = false;
    const el = document.createElement('canvas');
    host.appendChild(el);
    const initialMetrics = getPageMetrics(metaRef.current);
    const canvas = new Canvas(el, {
      width: Math.round(initialMetrics.widthPx),
      height: Math.round(initialMetrics.heightPx),
      backgroundColor: pagesRef.current[0]?.background || '#ffffff',
      preserveObjectStacking: true,
      selection: true,
    });
    canvasRef.current = canvas;

    const onSelection = () => forceSelection((t) => t + 1);
    const onContentChange = () => {
      if (loadingRef.current) return;
      forceSelection((t) => t + 1);
      scheduleSaveRef.current();
    };
    canvas.on('selection:created', onSelection);
    canvas.on('selection:updated', onSelection);
    canvas.on('selection:cleared', onSelection);
    canvas.on('object:added', onContentChange);
    canvas.on('object:modified', onContentChange);
    canvas.on('object:removed', onContentChange);
    canvas.on('text:changed', onContentChange);

    window.setTimeout(() => {
      if (cancelled) return;
      fitToScreenRef.current(false);
      void loadCanvasPageRef.current(activePageIdRef.current, false);
    }, 0);

    return () => {
      cancelled = true;
      const hadPendingSave = saveTimerRef.current !== null;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (hadPendingSave) {
        try {
          persistCurrentDoc();
        } catch {
          /* ignore */
        }
      }
      canvasRef.current = null;
      try {
        canvas.dispose();
      } catch {
        /* ignore */
      }
      host.innerHTML = '';
    };
  }, []);

  useEffect(() => {
    if (canvasRef.current) applyMetricsToCanvas(canvasRef.current, meta, zoom);
  }, [meta.size, meta.orientation, meta.customWidth, meta.customHeight, zoom]);

  const updateMeta = (patch: Partial<DocMeta>) => {
    const next = { ...metaRef.current, ...patch };
    metaRef.current = next;
    setMeta(next);
    scheduleSave();
  };

  const changeZoom = (delta: number) => {
    const next = Math.max(0.25, Math.min(2.5, Number((zoomRef.current + delta).toFixed(2))));
    zoomRef.current = next;
    setZoom(next);
  };

  const switchPage = async (pageId: string) => {
    if (pageId === requestedPageIdRef.current) return;
    flushActivePage();
    await loadCanvasPage(pageId);
  };

  const duplicatePage = async (pageId: string) => {
    flushActivePage();
    const list = [...pagesRef.current];
    const index = list.findIndex((page) => page.id === pageId);
    if (index < 0) return;
    const source = list[index];
    const sourceContent = contentsRef.current.get(pageId) || null;
    let cloned: PageDocCanvas | null = null;
    if (sourceContent) {
      try {
        cloned = JSON.parse(JSON.stringify(sourceContent)) as PageDocCanvas;
      } catch {
        cloned = null;
      }
    }
    const copy: PageMeta = { id: createId('page'), background: source.background };
    contentsRef.current.set(copy.id, cloned);
    list.splice(index + 1, 0, copy);
    pagesRef.current = list;
    setPages(list);
    await loadCanvasPage(copy.id);
    scheduleSave();
  };

  const deletePage = async (pageId: string) => {
    if (pagesRef.current.length <= 1) return;
    flushActivePage();
    const list = pagesRef.current;
    const index = list.findIndex((page) => page.id === pageId);
    if (index < 0) return;
    const next = list.filter((page) => page.id !== pageId);
    contentsRef.current.delete(pageId);
    pagesRef.current = next;
    setPages(next);
    if (activePageIdRef.current === pageId || requestedPageIdRef.current === pageId) {
      const fallback = next[Math.min(index, next.length - 1)];
      await loadCanvasPage(fallback.id);
    }
    scheduleSave();
  };

  const setPageBackground = (color: string) => {
    const id = activePageIdRef.current;
    const next = pagesRef.current.map((page) => (page.id === id ? { ...page, background: color } : page));
    pagesRef.current = next;
    setPages(next);
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.backgroundColor = color;
      canvas.requestRenderAll();
    }
    scheduleSave();
  };

  const nextSpot = (approxWidth: number, approxHeight: number) => {
    const { widthPx, heightPx } = getPageMetrics(metaRef.current);
    const count = canvasRef.current?.getObjects().length || 0;
    const offset = (count % 6) * 18;
    const left = Math.max(16, Math.min(widthPx - approxWidth - 16, widthPx / 2 - approxWidth / 2 + offset));
    const top = Math.max(16, Math.min(heightPx - approxHeight - 16, heightPx / 3 - approxHeight / 2 + offset));
    return { left, top };
  };

  const addObject = (obj: unknown) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.add(obj as any);
    canvas.setActiveObject(obj as any);
    canvas.requestRenderAll();
    forceSelection((t) => t + 1);
    scheduleSave();
  };

  const addTextBox = () => {
    const { left, top } = nextSpot(352, 82);
    addObject(
      new TextBox('Double-click to edit text', {
        left,
        top,
        width: 320,
        fontSize: 18,
        fontFamily: 'Georgia',
        fill: '#0f172a',
        textAlign: 'left',
        boxFill: '#ffffff',
        boxBorder: '#2563eb',
        boxBorderWidth: 2,
        boxRadius: 12,
        boxPadding: 16,
      })
    );
  };

  const addText = () => {
    const { left, top } = nextSpot(380, 60);
    addObject(
      new Textbox('Double-click to edit text', {
        left,
        top,
        width: 380,
        fontSize: 18,
        fontFamily: 'Georgia',
        fill: '#0f172a',
        textAlign: 'left',
      })
    );
  };

  const addRect = () => {
    const { left, top } = nextSpot(200, 130);
    addObject(
      new Rect({
        left,
        top,
        width: 200,
        height: 130,
        fill: '#dbeafe',
        stroke: '#2563eb',
        strokeWidth: 2,
        rx: 12,
        ry: 12,
        strokeUniform: true,
      })
    );
  };

  const addEllipse = () => {
    const { left, top } = nextSpot(160, 160);
    addObject(
      new Ellipse({
        left,
        top,
        rx: 80,
        ry: 80,
        fill: '#dcfce7',
        stroke: '#16a34a',
        strokeWidth: 2,
        strokeUniform: true,
      })
    );
  };

  const addTriangle = () => {
    const { left, top } = nextSpot(150, 130);
    addObject(
      new Triangle({
        left,
        top,
        width: 150,
        height: 130,
        fill: '#fef3c7',
        stroke: '#ea580c',
        strokeWidth: 2,
        strokeUniform: true,
      })
    );
  };

  const addLine = () => {
    const { left, top } = nextSpot(220, 20);
    addObject(
      new Line([left, top, left + 220, top], {
        stroke: '#334155',
        strokeWidth: 2,
        strokeUniform: true,
        padding: 12,
      })
    );
  };

  const onImagePicked = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canvasRef.current) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const image = await FabricImage.fromURL(dataUrl);
      const maxWidth = Math.min(360, getPageMetrics(metaRef.current).widthPx - 80);
      const scale = Math.min(1, maxWidth / (image.width || 1), 420 / (image.height || 1));
      const width = (image.width || 0) * scale;
      const height = (image.height || 0) * scale;
      image.set({ scaleX: scale, scaleY: scale, ...nextSpot(width, height) });
      addObject(image);
    } catch (error) {
      console.error('Could not add image', error);
    }
  };

  const updateSelected = (patch: Record<string, unknown>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const targets = canvas.getActiveObjects();
    targets.forEach((obj: any) => {
      obj.set(patch);
      if (isTextBox(obj)) {
        if ('boxPadding' in patch) obj.set('padding', obj.boxPadding);
        obj.objectCaching = false;
      }
      if (obj.initDimensions && ('fontSize' in patch || 'fontFamily' in patch || 'fontWeight' in patch || 'fontStyle' in patch || 'underline' in patch || 'textAlign' in patch)) {
        try {
          obj.initDimensions();
        } catch {
          /* ignore */
        }
      }
      obj.dirty = true;
      obj.setCoords();
    });
    canvas.requestRenderAll();
    forceSelection((t) => t + 1);
    scheduleSave();
  };

  const deleteSelected = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const objects = canvas.getActiveObjects();
    if (objects.length === 0) return;
    objects.forEach((obj) => canvas.remove(obj));
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    forceSelection((t) => t + 1);
    scheduleSave();
  };
  deleteSelectedRef.current = deleteSelected;

  const duplicateSelected = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const active = canvas.getActiveObject() as any;
    if (!active) return;
    const cloned = (await active.clone()) as any;
    cloned.set({ left: (active.left || 0) + 20, top: (active.top || 0) + 20 });
    if (isTextBox(cloned)) cloned.objectCaching = false;
    canvas.add(cloned);
    canvas.setActiveObject(cloned);
    canvas.requestRenderAll();
    forceSelection((t) => t + 1);
    scheduleSave();
  };
  duplicateSelectedRef.current = duplicateSelected;

  const moveLayer = (direction: 'front' | 'back') => {
    const canvas = canvasRef.current;
    const active = canvas?.getActiveObject();
    if (!canvas || !active) return;
    if (direction === 'front') canvas.bringObjectToFront(active);
    else canvas.sendObjectToBack(active);
    canvas.requestRenderAll();
    scheduleSave();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const active = canvas.getActiveObject() as any;
      if ((event.key === 'Delete' || event.key === 'Backspace') && active && !active.isEditing) {
        event.preventDefault();
        deleteSelectedRef.current();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && active) {
        event.preventDefault();
        void duplicateSelectedRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const renderPageToDataUrl = async (page: PageMeta, scale: number): Promise<string> => {
    const metrics = getPageMetrics(metaRef.current);
    const canvasElement = document.createElement('canvas');
    const staticCanvas = new StaticCanvas(canvasElement, {
      width: Math.round(metrics.widthPx),
      height: Math.round(metrics.heightPx),
      backgroundColor: page.background,
      enableRetinaScaling: false,
    });
    try {
      const content = contentsRef.current.get(page.id) || null;
      const objects = content && Array.isArray(content.objects) ? content.objects : [];
      if (content && objects.length > 0) {
        await staticCanvas.loadFromJSON(content as any);
        staticCanvas.backgroundColor = page.background;
      }
      staticCanvas.renderAll();
      return staticCanvas.toDataURL({ format: 'png', multiplier: scale });
    } finally {
      try {
        staticCanvas.dispose();
      } catch {
        /* ignore */
      }
    }
  };

  const exportPng = async () => {
    flushActivePage();
    const page = pagesRef.current.find((item) => item.id === activePageIdRef.current);
    if (!page) return;
    setExporting('png');
    try {
      const url = await renderPageToDataUrl(page, 2);
      const index = pagesRef.current.findIndex((item) => item.id === page.id) + 1;
      const name = `${(metaRef.current.title || 'document').replace(/[^\w-]+/g, '_')}_page_${index}.png`;
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setExporting(null);
    }
  };

  const printDocument = async () => {
    flushActivePage();
    setExporting('print');
    try {
      const metrics = getPageMetrics(metaRef.current);
      const urls: string[] = [];
      for (const page of pagesRef.current) urls.push(await renderPageToDataUrl(page, 2));
      const win = window.open('', '_blank');
      if (!win) {
        window.alert('Please allow pop-ups to print this document.');
        return;
      }
      const html = `<!doctype html><html><head><title>${escapeHtml(metaRef.current.title || 'Document')}</title><style>@page { size: ${metrics.widthMm}mm ${metrics.heightMm}mm; margin: 0; } * { box-sizing: border-box; } html, body { margin: 0; padding: 0; background: #ffffff; } img { display: block; width: 100%; page-break-after: always; break-after: page; } img:last-child { page-break-after: auto; break-after: auto; }</style></head><body>${urls
        .map((url) => `<img src="${url}" alt="Page" />`)
        .join('')}</body></html>`;
      win.document.open();
      win.document.write(html);
      win.document.close();
      /* The print call stays in this window: the print page carries no script of its own. */
      win.focus();
      const startPrint = () => {
        try {
          win.print();
        } catch {
          /* The user closed the print window. */
        }
      };
      if (win.document.readyState === 'complete') window.setTimeout(startPrint, 300);
      else win.addEventListener('load', () => window.setTimeout(startPrint, 300), { once: true });
    } finally {
      setExporting(null);
    }
  };

  const handleClose = () => {
    flushActivePage();
    saveNow();
    onClose();
  };

  /* Reload from storage when the assistant changes this document, and close if it was deleted. */
  useEffect(() => {
    const reloadFromStorage = () => {
      const stored = storageService.getPageDocument(doc.id);
      if (!stored) {
        onClose();
        return;
      }
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const nextMeta: DocMeta = {
        title: stored.title,
        size: stored.size,
        orientation: stored.orientation,
        customWidth: stored.customWidth,
        customHeight: stored.customHeight,
      };
      metaRef.current = nextMeta;
      setMeta(nextMeta);
      const nextPages = stored.pages.map((page) => ({ id: page.id, background: page.background }));
      pagesRef.current = nextPages;
      setPages(nextPages);
      contentsRef.current = new Map(stored.pages.map((page) => [page.id, page.content || null]));
      let nextActive = activePageIdRef.current;
      if (!nextPages.some((page) => page.id === nextActive)) {
        nextActive = nextPages[0]?.id || '';
      }
      if (canvasRef.current) applyMetricsToCanvas(canvasRef.current, nextMeta, zoomRef.current);
      void loadCanvasPageRef.current(nextActive, false);
      setSaveStatus('saved');
    };
    const onExternal = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail && detail !== doc.id) return;
      reloadFromStorage();
    };
    window.addEventListener(PAGE_DOC_EXTERNAL_EVENT, onExternal);
    return () => window.removeEventListener(PAGE_DOC_EXTERNAL_EVENT, onExternal);
  }, [doc.id, onClose]);

  /* Let the assistant export the current page or print the document. */
  useEffect(() => {
    setAssistantHandlers({
      exportPagePng: async () => {
        await exportPng();
      },
      printPageDocument: async () => {
        await printDocument();
      },
    });
    return () => clearAssistantHandlers(['exportPagePng', 'printPageDocument']);
  }, []);

  const activePage = pages.find((page) => page.id === activePageId) || pages[0];
  const metrics = getPageMetrics(meta);
  const selected = (canvasRef.current?.getActiveObject() as any) || null;
  const kind = selected ? objectKind(selected) : null;
  const isText = kind === 'textbox' || kind === 'text';

  return (
    <div className={embedded ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-slate-100 dark:bg-slate-950' : 'fixed inset-0 z-[70] flex flex-col bg-slate-100 dark:bg-slate-950'}>
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
        {onOpenFiles && (
          <button
            onClick={onOpenFiles}
            className={`${toolbarBtn} ${filesOpen ? 'border-primary-500 text-primary-700 dark:text-primary-300' : ''}`}
            title={filesOpen ? 'Hide the file list' : 'Show the file list'}
            aria-label={filesOpen ? 'Hide the file list' : 'Show the file list'}
            aria-expanded={filesOpen}
          >
            <MenuIcon className="h-4 w-4" /> Files
          </button>
        )}
        {!embedded && (
          <button onClick={handleClose} className={toolbarBtn}>
            <BackIcon className="h-4 w-4" /> Back
          </button>
        )}
        <input
          value={meta.title}
          onChange={(e) => updateMeta({ title: e.target.value })}
          placeholder="Document title"
          aria-label="Document title"
          className="min-w-[8rem] max-w-md flex-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500 dark:border-slate-700 dark:bg-slate-900"
        />
        <span className="hidden text-xs text-gray-400 sm:inline">{saveStatus === 'saving' ? 'Saving…' : 'Saved'}</span>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => void exportPng()} disabled={exporting !== null} className={toolbarBtn} title="Download this page as a PNG image">
            PNG
          </button>
          <button onClick={() => void printDocument()} disabled={exporting !== null} className={toolbarBtn} title="Print all pages or save as PDF">
            Print / PDF
          </button>
          {headerActions}
          {!embedded && (
            <button onClick={handleClose} className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-primary-700">
              Done
            </button>
          )}
        </div>
      </header>

      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-200 bg-white/80 px-4 py-2 dark:border-slate-800 dark:bg-slate-900/80">
        <button
          onClick={() => setPagesOpen((open) => !open)}
          className={`${toolbarBtn} ${pagesOpen ? 'border-primary-500 text-primary-700 dark:text-primary-300' : ''}`}
          title={pagesOpen ? 'Hide pages list' : 'Show pages list'}
          aria-label={pagesOpen ? 'Hide pages list' : 'Show pages list'}
          aria-expanded={pagesOpen}
        >
          <MenuIcon className="h-4 w-4" />
          Pages
        </button>

        <span className="hidden h-6 w-px bg-gray-200 dark:bg-slate-700 sm:inline-block" />

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">Insert</span>
          <button onClick={addTextBox} className={toolbarBtn} title="Add a boxed text box you can style">Text box</button>
          <button onClick={addText} className={toolbarBtn}>Text</button>
          <button onClick={addRect} className={toolbarBtn}>Rectangle</button>
          <button onClick={addEllipse} className={toolbarBtn}>Circle</button>
          <button onClick={addTriangle} className={toolbarBtn}>Triangle</button>
          <button onClick={addLine} className={toolbarBtn}>Line</button>
          <button onClick={() => fileInputRef.current?.click()} className={toolbarBtn}>Image</button>
          <input ref={fileInputRef} type="file" accept="image/*" onChange={(e) => void onImagePicked(e)} className="hidden" />
        </div>

        <span className="hidden h-6 w-px bg-gray-200 dark:bg-slate-700 sm:inline-block" />

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Page</span>
          <select
            aria-label="Paper size"
            value={meta.size}
            onChange={(e) => {
              const nextSize = e.target.value as PageDocSize;
              if (nextSize === 'custom') {
                const current = getPageMetrics(metaRef.current);
                updateMeta({ size: nextSize, customWidth: Math.min(current.widthMm, current.heightMm), customHeight: Math.max(current.widthMm, current.heightMm) });
              } else {
                updateMeta({ size: nextSize });
              }
            }}
            className={selectCls}
          >
            {PAGE_SIZE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <select aria-label="Orientation" value={meta.orientation} onChange={(e) => updateMeta({ orientation: e.target.value as PageDocOrientation })} className={selectCls}>
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
          {meta.size === 'custom' && (
            <span className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
              <input
                type="number"
                aria-label="Custom page width in mm"
                value={meta.customWidth}
                min={40}
                max={1200}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value)) updateMeta({ customWidth: Math.max(40, Math.min(1200, value)) });
                }}
                className="w-16 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              ×
              <input
                type="number"
                aria-label="Custom page height in mm"
                value={meta.customHeight}
                min={40}
                max={1200}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isFinite(value)) updateMeta({ customHeight: Math.max(40, Math.min(1200, value)) });
                }}
                className="w-16 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              mm
            </span>
          )}
          <label className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400" title="Page background colour">
            Page colour
            <input
              type="color"
              aria-label="Page background colour"
              value={/^#[0-9a-fA-F]{6}$/.test(activePage?.background || '') ? activePage.background : '#ffffff'}
              onChange={(e) => setPageBackground(e.target.value)}
              className="h-7 w-9 cursor-pointer rounded border border-gray-200 bg-transparent p-0.5 dark:border-slate-700"
            />
          </label>
        </div>

        <span className="hidden h-6 w-px bg-gray-200 dark:bg-slate-700 sm:inline-block" />

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Zoom</span>
          <button onClick={() => changeZoom(-0.1)} className={toolbarBtn} aria-label="Zoom out">−</button>
          <span className="w-11 text-center text-xs font-semibold">{Math.round(zoom * 100)}%</span>
          <button onClick={() => changeZoom(0.1)} className={toolbarBtn} aria-label="Zoom in">+</button>
          <button onClick={() => fitToScreen()} className={toolbarBtn}>Fit</button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {pagesOpen && (
        <aside className="w-44 shrink-0 overflow-y-auto border-r border-gray-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Pages</p>
            <button onClick={() => void addPage()} className="rounded-lg p-1.5 text-primary-600 hover:bg-primary-50 dark:hover:bg-slate-800" title="Add page" aria-label="Add page">
              <PlusIcon className="h-4 w-4" />
            </button>
          </div>
          <div className="space-y-2">
            {pages.map((page, index) => (
              <div
                key={page.id}
                className={`rounded-xl border p-2 ${
                  page.id === activePageId ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20' : 'border-gray-200 dark:border-slate-800'
                }`}
              >
                <button onClick={() => void switchPage(page.id)} className="flex w-full items-center gap-2 text-left">
                  <span
                    className="grid h-9 w-7 shrink-0 place-items-center rounded border border-gray-300 text-[11px] font-bold text-gray-700 dark:border-slate-700"
                    style={{ background: page.background }}
                  >
                    {index + 1}
                  </span>
                  <span className="text-xs font-semibold">Page {index + 1}</span>
                </button>
                <div className="mt-1.5 flex items-center gap-1">
                  <button
                    onClick={() => void duplicatePage(page.id)}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-md border border-gray-200 px-1.5 py-1 text-[10px] font-semibold text-gray-500 hover:text-primary-600 dark:border-slate-700"
                    title="Duplicate page"
                  >
                    <CopyIcon className="h-3 w-3" /> Copy
                  </button>
                  <button
                    onClick={() => void deletePage(page.id)}
                    disabled={pages.length <= 1}
                    className="rounded-md border border-gray-200 p-1 text-gray-400 hover:text-red-500 disabled:opacity-30 dark:border-slate-700"
                    title="Delete page"
                    aria-label={`Delete page ${index + 1}`}
                  >
                    <TrashIcon className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </aside>
        )}

        <div ref={stageRef} className="flex flex-1 items-start justify-center overflow-auto bg-slate-200/70 p-8 dark:bg-slate-950">
          <div className="shrink-0 shadow-2xl ring-1 ring-black/10" style={{ backgroundColor: activePage?.background || '#ffffff' }}>
            <div ref={canvasHostRef} />
          </div>
        </div>

        <aside className="w-72 shrink-0 overflow-y-auto border-l border-gray-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          {!selected ? (
            <div className="space-y-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Properties</p>
                <p className="mt-2 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                  Select a text box or shape on the page to edit its fill colour, border colour, border width, text and corner radius. Double-click any text to
                  type inside it, and drag the corner handles to resize.
                </p>
              </div>
              <div className="space-y-1 rounded-xl border border-gray-200 p-3 dark:border-slate-800">
                <p className="text-xs font-semibold">
                  Page {pages.findIndex((page) => page.id === activePageId) + 1} of {pages.length}
                </p>
                <p className="text-[11px] text-gray-400">
                  {metrics.widthMm} × {metrics.heightMm} mm · {meta.orientation}
                </p>
              </div>
              <div className="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-slate-800">
                <p className="text-xs font-semibold">Tips</p>
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-gray-500 dark:text-gray-400">
                  <li>Add a text box, then edit its fill and border colours here.</li>
                  <li>Double-click text or a text box to type.</li>
                  <li>Use Delete to remove a selected object, or Ctrl+D to duplicate it.</li>
                  <li>Change paper size and orientation above for the whole document.</li>
                </ul>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Selected</p>
                <p className="text-sm font-semibold">{KIND_LABELS[kind || 'other']}</p>
                {isText && <p className="mt-0.5 text-[11px] text-gray-400">Double-click on the page to edit the words.</p>}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button onClick={() => void duplicateSelected()} className={toolbarBtn} title="Duplicate (Ctrl+D)">
                  Duplicate
                </button>
                <button onClick={() => moveLayer('front')} className={toolbarBtn} title="Bring to front">
                  Front
                </button>
                <button onClick={() => moveLayer('back')} className={toolbarBtn} title="Send to back">
                  Back
                </button>
                <button onClick={deleteSelected} className={`${toolbarBtn} text-red-600 dark:text-red-400`} title="Delete (Del)">
                  Delete
                </button>
              </div>

              {kind !== 'line' && kind !== 'image' && (
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400">Quick colours</p>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        title={color}
                        onClick={() => updateSelected({ fill: color })}
                        className="h-5 w-5 rounded-md border border-gray-200 dark:border-slate-700"
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                </div>
              )}

              {isText && (
                <div className="space-y-2.5 border-t border-gray-200 pt-3 dark:border-slate-800">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Text</p>
                  <ColorField label={kind === 'textbox' ? 'Text colour' : 'Colour'} value={selected.fill || '#000000'} onChange={(value) => updateSelected({ fill: value })} />
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-500 dark:text-gray-400">Font</span>
                    <select value={selected.fontFamily || 'Arial'} onChange={(e) => updateSelected({ fontFamily: e.target.value })} className={selectCls}>
                      {FONT_FAMILIES.map((font) => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                      {selected.fontFamily && !FONT_FAMILIES.includes(selected.fontFamily) && <option value={selected.fontFamily}>{selected.fontFamily}</option>}
                    </select>
                  </label>
                  <NumberField label="Font size" value={Number(selected.fontSize) || 18} min={6} max={400} onChange={(value) => updateSelected({ fontSize: value })} suffix="px" />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-500 dark:text-gray-400">Style</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Bold"
                        onClick={() => updateSelected({ fontWeight: selected.fontWeight === 'bold' ? 'normal' : 'bold' })}
                        className={`h-7 w-7 rounded-md border text-xs font-bold ${
                          selected.fontWeight === 'bold' ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/30' : 'border-gray-200 dark:border-slate-700'
                        }`}
                      >
                        B
                      </button>
                      <button
                        type="button"
                        title="Italic"
                        onClick={() => updateSelected({ fontStyle: selected.fontStyle === 'italic' ? 'normal' : 'italic' })}
                        className={`h-7 w-7 rounded-md border text-xs italic ${
                          selected.fontStyle === 'italic' ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/30' : 'border-gray-200 dark:border-slate-700'
                        }`}
                      >
                        I
                      </button>
                      <button
                        type="button"
                        title="Underline"
                        onClick={() => updateSelected({ underline: !selected.underline })}
                        className={`h-7 w-7 rounded-md border text-xs underline ${
                          selected.underline ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-900/30' : 'border-gray-200 dark:border-slate-700'
                        }`}
                      >
                        U
                      </button>
                    </div>
                  </div>
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-xs text-gray-500 dark:text-gray-400">Align</span>
                    <select value={selected.textAlign || 'left'} onChange={(e) => updateSelected({ textAlign: e.target.value })} className={selectCls}>
                      <option value="left">Left</option>
                      <option value="center">Center</option>
                      <option value="right">Right</option>
                      <option value="justify">Justify</option>
                    </select>
                  </label>
                </div>
              )}

              {kind === 'textbox' && (
                <div className="space-y-2.5 border-t border-gray-200 pt-3 dark:border-slate-800">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Text box</p>
                  <ColorField label="Box fill" value={selected.boxFill || '#ffffff'} onChange={(value) => updateSelected({ boxFill: value })} allowClear />
                  <ColorField label="Border colour" value={selected.boxBorder || '#2563eb'} onChange={(value) => updateSelected({ boxBorder: value })} allowClear />
                  <NumberField label="Border width" value={Number(selected.boxBorderWidth) || 0} min={0} max={30} step={0.5} onChange={(value) => updateSelected({ boxBorderWidth: value })} suffix="px" />
                  <NumberField label="Corner radius" value={Number(selected.boxRadius) || 0} min={0} max={200} onChange={(value) => updateSelected({ boxRadius: value })} suffix="px" />
                  <NumberField label="Inner padding" value={Number(selected.boxPadding) || 0} min={0} max={80} onChange={(value) => updateSelected({ boxPadding: value })} suffix="px" />
                </div>
              )}

              {kind === 'rect' && (
                <div className="space-y-2.5 border-t border-gray-200 pt-3 dark:border-slate-800">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Rectangle</p>
                  <ColorField label="Fill colour" value={selected.fill || '#dbeafe'} onChange={(value) => updateSelected({ fill: value })} allowClear />
                  <ColorField label="Border colour" value={selected.stroke || '#2563eb'} onChange={(value) => updateSelected({ stroke: value })} allowClear />
                  <NumberField label="Border width" value={Number(selected.strokeWidth) || 0} min={0} max={30} step={0.5} onChange={(value) => updateSelected({ strokeWidth: value })} suffix="px" />
                  <NumberField
                    label="Corner radius"
                    value={Number(selected.rx) || 0}
                    min={0}
                    max={200}
                    onChange={(value) => updateSelected({ rx: value, ry: value })}
                    suffix="px"
                  />
                </div>
              )}

              {(kind === 'ellipse' || kind === 'triangle') && (
                <div className="space-y-2.5 border-t border-gray-200 pt-3 dark:border-slate-800">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">{KIND_LABELS[kind]}</p>
                  <ColorField label="Fill colour" value={selected.fill || '#dbeafe'} onChange={(value) => updateSelected({ fill: value })} allowClear />
                  <ColorField label="Border colour" value={selected.stroke || '#2563eb'} onChange={(value) => updateSelected({ stroke: value })} allowClear />
                  <NumberField label="Border width" value={Number(selected.strokeWidth) || 0} min={0} max={30} step={0.5} onChange={(value) => updateSelected({ strokeWidth: value })} suffix="px" />
                </div>
              )}

              {kind === 'line' && (
                <div className="space-y-2.5 border-t border-gray-200 pt-3 dark:border-slate-800">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">Line</p>
                  <ColorField label="Line colour" value={selected.stroke || '#334155'} onChange={(value) => updateSelected({ stroke: value })} />
                  <NumberField label="Line width" value={Number(selected.strokeWidth) || 0} min={0.5} max={30} step={0.5} onChange={(value) => updateSelected({ strokeWidth: value })} suffix="px" />
                </div>
              )}

              <div className="space-y-1 border-t border-gray-200 pt-3 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-gray-500 dark:text-gray-400">Opacity</span>
                  <span className="text-[11px] text-gray-400">{Math.round((selected.opacity ?? 1) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((selected.opacity ?? 1) * 100)}
                  onChange={(e) => updateSelected({ opacity: Number(e.target.value) / 100 })}
                  className="w-full accent-primary-600"
                />
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
