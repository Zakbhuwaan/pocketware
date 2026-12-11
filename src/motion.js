// Shared GSAP setup. Everything respects "Reduce motion".
import { gsap } from 'gsap';
import { Flip } from 'gsap/Flip';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(Flip, useGSAP);
gsap.defaults({ ease: 'power3.out', duration: 0.45 });

export const calm = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export { gsap, Flip, useGSAP };
