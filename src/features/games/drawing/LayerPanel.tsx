import { useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, Layers, Plus, Trash2, Lock, Unlock, Pencil } from "lucide-react";
import { MAX_PAINT_LAYERS, type LayerCommand, type LayeredDrawing } from "./layers";

export function LayerPanel({
  drawing, onCommand, disabled = false,
}: {
  drawing: LayeredDrawing;
  onCommand: (command: LayerCommand) => void;
  disabled?: boolean;
}) {
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const active = drawing.layers.find((layer) => layer.id === drawing.activeLayerId)!;
  const deleting = drawing.layers.find((layer) => layer.id === pendingDelete);
  const renaming = rename && drawing.layers.some((layer) => layer.id === rename.id);
  function saveName() {
    if (!rename || !renaming || !rename.name.trim() || disabled) return;
    onCommand({ type: "update", id: rename.id, change: { name: rename.name.trim() } });
    setRename(null);
  }
  const addLayer = () => {
    // Use a new unused local id; never reuse an existing layer's identity.
    let suffix = 1;
    while (drawing.layers.some((layer) => layer.id === "layer-" + suffix)) suffix++;
    onCommand({ type: "add", id: "layer-" + suffix, name: "طبقة " + suffix });
  };
  return (
    <section className="desk-layer-panel" dir="rtl" aria-label="طبقات الرسم">
      <div className="desk-layer-title">
        <strong><Layers size={18} aria-hidden="true" /> الطبقات</strong>
        <button type="button" aria-label="إضافة طبقة" disabled={disabled || drawing.layers.length >= MAX_PAINT_LAYERS} onClick={addLayer}>
          <Plus size={18} aria-hidden="true" /> إضافة
        </button>
      </div>
      <p className="desk-layer-note">{drawing.layers.length} / {MAX_PAINT_LAYERS} طبقات · الأعلى يظهر أمام الأسفل.</p>
      <div className="desk-layer-stack" role="group" aria-label="ترتيب الطبقات">
        {[...drawing.layers].reverse().map((layer, position) => {
          const index = drawing.layers.length - position - 1;
          return (
            <div className="desk-layer-row" key={layer.id} data-active={layer.id === drawing.activeLayerId}>
              <button type="button" className="desk-layer-select" disabled={disabled} aria-pressed={layer.id === drawing.activeLayerId}
                onClick={() => onCommand({ type: "select", id: layer.id })}>{layer.name}</button>
              <button type="button" disabled={disabled} aria-label={(layer.visible ? "إخفاء " : "إظهار ") + layer.name}
                onClick={() => onCommand({ type: "update", id: layer.id, change: { visible: !layer.visible } })}>
                {layer.visible ? <Eye size={17} /> : <EyeOff size={17} />}
              </button>
              <button type="button" disabled={disabled || index === drawing.layers.length - 1} aria-label={"رفع " + layer.name}
                onClick={() => onCommand({ type: "move", id: layer.id, to: index + 1 })}><ArrowUp size={17} /></button>
              <button type="button" disabled={disabled || index === 0} aria-label={"خفض " + layer.name}
                onClick={() => onCommand({ type: "move", id: layer.id, to: index - 1 })}><ArrowDown size={17} /></button>
              <button type="button" disabled={disabled || layer.locked || drawing.layers.length === 1} aria-label={"حذف " + layer.name}
                onClick={() => setPendingDelete(layer.id)}><Trash2 size={17} /></button>
            </div>
          );
        })}
      </div>
      <div className="desk-layer-title">
        <button type="button" disabled={disabled} aria-label="إعادة تسمية الطبقة المحددة" onClick={() => setRename({ id: active.id, name: active.name })}>
          <Pencil size={16} aria-hidden="true" /> تسمية
        </button>
        <button type="button" disabled={disabled} aria-pressed={!!active.locked} aria-label={active.locked ? "فتح قفل الطبقة المحددة" : "قفل الطبقة المحددة"}
          onClick={() => onCommand({ type: "update", id: active.id, change: { locked: !active.locked } })}>
          {active.locked ? <Unlock size={16} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />} {active.locked ? "فتح القفل" : "قفل الرسم"}
        </button>
      </div>
      {rename && renaming && (
        <div className="desk-layer-confirm" role="group" aria-label="تسمية الطبقة">
          <input aria-label="اسم الطبقة الجديد" maxLength={60} value={rename.name} disabled={disabled}
            style={{ width: "100%", minHeight: 44, marginBottom: 4 }}
            onChange={(event) => setRename({ ...rename, name: event.target.value })}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); saveName(); } }} />
          <button type="button" disabled={disabled || !rename.name.trim()} onClick={saveName}>حفظ الاسم</button>
          <button type="button" onClick={() => setRename(null)}>إلغاء التسمية</button>
        </div>
      )}
      <label className="desk-layer-opacity">
        <span>شفافية الطبقة المحددة: {Math.round(active.opacity * 100)}٪</span>
        <input type="range" min="0" max="100" step="5" value={Math.round(active.opacity * 100)}
          disabled={disabled} aria-label="شفافية الطبقة المحددة"
          onChange={(event) => onCommand({ type: "update", id: active.id, change: { opacity: Number(event.target.value) / 100 } })} />
      </label>
      {active.locked && <p role="status" className="desk-layer-note">الطبقة مقفلة لحماية الرسم والمسح والحذف. يمكنك فتح القفل عند الحاجة.</p>}
      {!active.visible && <p role="status" className="desk-layer-note">الطبقة المحددة مخفية. أظهرها أو اختر طبقة أخرى للرسم.</p>}
      {deleting && (
        <div className="desk-layer-confirm" role="group" aria-label="تأكيد حذف الطبقة">
          <p>حذف «{deleting.name}» بما فيها من رسومات؟</p>
          <button type="button" disabled={disabled || deleting.locked || drawing.layers.length === 1} onClick={() => {
            onCommand({ type: "remove", id: deleting.id });
            setPendingDelete(null);
          }}>تأكيد الحذف</button>
          <button type="button" onClick={() => setPendingDelete(null)}>إلغاء</button>
        </div>
      )}
      <p className="desk-layer-note">خطوط صفحة التلوين الأصلية ثابتة خارج طبقات الرسم.</p>
    </section>
  );
}
