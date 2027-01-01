/* 宣传片：首屏下面普普通通的一屏，跟着页面一起滚上来。填了片子就露面自动播，离开就停 */
import { t } from './i18n/index.ts';
export class Film {
  constructor(f) {
    this.f = f;
    const q = s => f.querySelector(s);
    this.v = q('video');
    this.nt = q('.note');
    const m = f.dataset.film;
    this.off = !m || m === 'off';
    this.src = !this.off && m !== 'cover' ? m : '';
    if (this.off) {
      f.remove();
      return;
    }
    if (this.src) {
      f.classList.add('has');
      this.v.src = this.src;
      document.querySelectorAll('[data-how]').forEach(a => {
        a.setAttribute('href', '#film');
      });
    }
    q('.play').onclick = () => {
      this.nt.textContent = t('film.soon');
      this.nt.classList.add('on');
      clearTimeout(this.nq);
      this.nq = setTimeout(() => this.nt.classList.remove('on'), 1800);
    };
    const s = q('.snd');
    s.onclick = () => {
      this.v.muted = !this.v.muted;
      f.classList.toggle('loud', !this.v.muted);
      s.setAttribute('aria-label', t(this.v.muted ? 'film.sound' : 'film.mute'));
    };
    q('.full').onclick = () => {
      const v = this.v;
      (v.requestFullscreen || v.webkitEnterFullscreen || (() => {})).call(v);
    };
  }
  scroll() {
    if (!this.src) return;
    const r = this.v.getBoundingClientRect(),
      v = (Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) / r.height > 0.55;
    if (v === this.on) return;
    this.on = v;
    v ? this.v.play().catch(() => {}) : this.v.pause();
  }
}
