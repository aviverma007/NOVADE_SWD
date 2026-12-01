import { useEffect, useRef, useState } from 'react';

/** draw-to-sign canvas; calls onChange(base64PngWithoutPrefix | null) */
export default function SignaturePad({ onChange }) {
  const ref = useRef(null);
  const drawing = useRef(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const c = ref.current;
    const ctx = c.getContext('2d');
    ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.strokeStyle = '#111';
    const pos = (e) => {
      const r = c.getBoundingClientRect();
      const p = e.touches ? e.touches[0] : e;
      return [(p.clientX - r.left) * (c.width / r.width), (p.clientY - r.top) * (c.height / r.height)];
    };
    const down = (e) => { e.preventDefault(); drawing.current = true; ctx.beginPath(); ctx.moveTo(...pos(e)); };
    const move = (e) => { if (!drawing.current) return; e.preventDefault(); ctx.lineTo(...pos(e)); ctx.stroke(); };
    const up = () => {
      if (!drawing.current) return;
      drawing.current = false; setDirty(true);
      onChange(c.toDataURL('image/png').split(',')[1]);
    };
    c.addEventListener('mousedown', down); c.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    c.addEventListener('touchstart', down, { passive: false }); c.addEventListener('touchmove', move, { passive: false });
    c.addEventListener('touchend', up);
    return () => {
      c.removeEventListener('mousedown', down); c.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      c.removeEventListener('touchstart', down); c.removeEventListener('touchmove', move); c.removeEventListener('touchend', up);
    };
  }, [onChange]);

  const clear = () => {
    const c = ref.current;
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
    setDirty(false); onChange(null);
  };

  return (
    <div className="sigpad">
      <canvas ref={ref} width={460} height={150} />
      <div className="sigpad-foot">
        <span className="muted">{dirty ? 'Signed' : 'Sign inside the box'}</span>
        <button type="button" className="btn ghost sm" onClick={clear}>Clear</button>
      </div>
    </div>
  );
}
