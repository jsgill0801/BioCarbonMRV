import React, { useEffect, useRef } from 'react';
import type { MotionValue } from 'framer-motion';

interface CarbonAtomCanvasProps {
  scrollVelocity: MotionValue<number> | number;
  scrollYProgress: MotionValue<number> | number;
  interactive?: boolean;
}

interface Atom {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  radius: number;
  angle1: number;
  angle2: number;
  angle3: number;
  rotSpeed1: number;
  rotSpeed2: number;
  rotSpeed3: number;
  alpha: number;
  pulse: number;
}

export const CarbonAtomCanvas: React.FC<CarbonAtomCanvasProps> = ({
  scrollVelocity,
  interactive = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const atomsRef = useRef<Atom[]>([]);
  const mouseRef = useRef<{ x: number; y: number; active: boolean }>({ x: 0, y: 0, active: false });
  const animFrameRef = useRef<number>(0);
  const scrollVelocityRef = useRef(scrollVelocity);

  useEffect(() => {
    scrollVelocityRef.current = scrollVelocity;
  }, [scrollVelocity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const handleResize = () => {
      if (!canvas) return;
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    };

    window.addEventListener('resize', handleResize);

    const initialAtoms: Atom[] = [];
    const count = 20;
    for (let i = 0; i < count; i++) {
      const z = 0.4 + Math.random() * 1.1;
      initialAtoms.push({
        x: Math.random() * width,
        y: Math.random() * height,
        z,
        vx: (Math.random() - 0.5) * 0.4 * z,
        vy: (-0.25 - Math.random() * 0.45) * z,
        radius: (13 + Math.random() * 13) * z,
        angle1: Math.random() * Math.PI * 2,
        angle2: Math.random() * Math.PI * 2,
        angle3: Math.random() * Math.PI * 2,
        rotSpeed1: (0.018 + Math.random() * 0.025) * (Math.random() > 0.5 ? 1 : -1),
        rotSpeed2: (0.014 + Math.random() * 0.02) * (Math.random() > 0.5 ? 1 : -1),
        rotSpeed3: (0.01 + Math.random() * 0.018) * (Math.random() > 0.5 ? 1 : -1),
        alpha: 0.35 + Math.random() * 0.45,
        pulse: Math.random() * Math.PI * 2,
      });
    }
    atomsRef.current = initialAtoms;

    const handleMouseMove = (e: MouseEvent) => {
      if (!interactive) return;
      mouseRef.current.x = e.clientX;
      mouseRef.current.y = e.clientY;
      mouseRef.current.active = true;
    };

    const handleMouseLeave = () => {
      mouseRef.current.active = false;
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mouseleave', handleMouseLeave);

    let lastTime = performance.now();

    const render = (time: number) => {
      if (document.hidden) {
        lastTime = time;
        animFrameRef.current = requestAnimationFrame(render);
        return;
      }

      const elapsedMs = time - lastTime;
      if (elapsedMs < 24) {
        animFrameRef.current = requestAnimationFrame(render);
        return;
      }

      const dt = Math.min(elapsedMs / 1000, 0.05);
      lastTime = time;

      ctx.clearRect(0, 0, width, height);

      const rawVel =
        typeof scrollVelocityRef.current === 'number'
          ? scrollVelocityRef.current
          : scrollVelocityRef.current.get() * 2000;
      const scrollPush = rawVel * 0.0006;
      const atoms = atomsRef.current;

      // Draw covalent bonds between nearby atoms
      for (let i = 0; i < atoms.length; i++) {
        const a1 = atoms[i];
        for (let j = i + 1; j < atoms.length; j++) {
          const a2 = atoms[j];
          const dx = a2.x - a1.x;
          const dy = a2.y - a1.y;
          const distSq = dx * dx + dy * dy;
          const maxDist = 140 * ((a1.z + a2.z) * 0.5);

          if (distSq < maxDist * maxDist) {
            const dist = Math.sqrt(distSq);
            const bondAlpha = (1 - dist / maxDist) * 0.2 * Math.min(a1.alpha, a2.alpha);
            ctx.beginPath();
            ctx.moveTo(a1.x, a1.y);
            ctx.lineTo(a2.x, a2.y);
            ctx.strokeStyle = `rgba(163, 190, 85, ${bondAlpha.toFixed(3)})`;
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }
        }
      }

      for (let i = atoms.length - 1; i >= 0; i--) {
        const a = atoms[i];
        a.y += a.vy * (1 + Math.abs(scrollPush) * 3) + scrollPush * 6;
        a.x += a.vx;
        a.pulse += dt * 2.2;

        if (mouseRef.current.active) {
          const mdx = mouseRef.current.x - a.x;
          const mdy = mouseRef.current.y - a.y;
          const distSq = mdx * mdx + mdy * mdy;
          if (distSq < 25600 && distSq > 1) {
            const mDist = Math.sqrt(distSq);
            const force = (1 - mDist / 160) * 2.0;
            a.x -= (mdx / mDist) * force;
            a.y -= (mdy / mDist) * force;
          }
        }

        if (a.y < -50) a.y = height + 30;
        if (a.y > height + 50) a.y = -30;
        if (a.x < -50) a.x = width + 30;
        if (a.x > width + 50) a.x = -30;

        a.angle1 += a.rotSpeed1;
        a.angle2 += a.rotSpeed2;
        a.angle3 += a.rotSpeed3;

        const currentRadius = a.radius * (1 + 0.05 * Math.sin(a.pulse));
        const effectiveAlpha = a.alpha;

        ctx.save();
        ctx.translate(a.x, a.y);

        // Outer L-shell ellipse & 4 electrons
        ctx.beginPath();
        ctx.ellipse(0, 0, currentRadius * 1.65, currentRadius * 0.62, a.angle2, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(163, 190, 85, ${(effectiveAlpha * 0.25).toFixed(2)})`;
        ctx.lineWidth = 0.9 * a.z;
        ctx.stroke();

        const cos2 = Math.cos(a.angle2);
        const sin2 = Math.sin(a.angle2);
        ctx.fillStyle = `rgba(217, 237, 146, ${(effectiveAlpha * 0.9).toFixed(2)})`;
        for (let e = 0; e < 4; e++) {
          const eAngle = a.angle1 + e * Math.PI * 0.5;
          const ex = Math.cos(eAngle) * currentRadius * 1.65;
          const ey = Math.sin(eAngle) * currentRadius * 0.62;
          const rx = ex * cos2 - ey * sin2;
          const ry = ex * sin2 + ey * cos2;
          ctx.beginPath();
          ctx.arc(rx, ry, 2.0 * a.z, 0, Math.PI * 2);
          ctx.fill();
        }

        // Inner K-shell ellipse & 2 electrons
        ctx.beginPath();
        ctx.ellipse(0, 0, currentRadius * 0.92, currentRadius * 0.44, -a.angle3, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(142, 172, 70, ${(effectiveAlpha * 0.3).toFixed(2)})`;
        ctx.lineWidth = 0.8 * a.z;
        ctx.stroke();

        const cos3 = Math.cos(-a.angle3);
        const sin3 = Math.sin(-a.angle3);
        ctx.fillStyle = `rgba(236, 248, 180, ${(effectiveAlpha * 0.85).toFixed(2)})`;
        for (let e = 0; e < 2; e++) {
          const eAngle = a.angle2 * 1.5 + e * Math.PI;
          const ex = Math.cos(eAngle) * currentRadius * 0.92;
          const ey = Math.sin(eAngle) * currentRadius * 0.44;
          const rx = ex * cos3 - ey * sin3;
          const ry = ex * sin3 + ey * cos3;
          ctx.beginPath();
          ctx.arc(rx, ry, 1.7 * a.z, 0, Math.PI * 2);
          ctx.fill();
        }

        // Halo + core nucleus
        ctx.beginPath();
        ctx.arc(0, 0, currentRadius * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(132, 169, 72, ${(effectiveAlpha * 0.28).toFixed(2)})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(0, 0, currentRadius * 0.27, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(205, 225, 130, ${(effectiveAlpha * 0.92).toFixed(2)})`;
        ctx.fill();

        ctx.restore();
      }

      animFrameRef.current = requestAnimationFrame(render);
    };

    animFrameRef.current = requestAnimationFrame(render);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseleave', handleMouseLeave);
      cancelAnimationFrame(animFrameRef.current);
    };
  }, [interactive]);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 pointer-events-none z-10 w-full h-full"
      style={{ opacity: 0.85 }}
    />
  );
};
