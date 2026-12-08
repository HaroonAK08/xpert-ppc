'use client';

import { useEffect } from 'react';

export function ScrollReveal() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const targets = Array.from(document.querySelectorAll<HTMLElement>('section, .card'));
    const seen = new WeakSet<HTMLElement>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        if (!entry.isIntersecting || seen.has(target)) continue;
        seen.add(target);
        target.animate(
          [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }],
          { duration: 550, easing: 'ease-out', fill: 'both' },
        );
        observer.unobserve(target);
      }
    }, { threshold: 0.16 });
    for (const target of targets) observer.observe(target);
    return () => observer.disconnect();
  }, []);
  return null;
}
