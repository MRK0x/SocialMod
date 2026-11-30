import { I18n } from '../core/i18n';
import { localizeError } from '../core/error-i18n';
import { IgError, IgWeb, PlaceRef, PostTag, TrackAudio, TrackRef, UploadedMedia, UserRef } from '../core/ig/web';
import { StoryUploader } from '../core/story-uploader';
import { ICON } from './story-editor/ui-copy';

/**
 * SocialMod Studio: the desktop publisher. Feed posts (single photo or
 * carousel of up to 20 photos/videos), Reels with Instagram music, people
 * tags, collaborators, location, hashtag check, Instagram-native scheduling,
 * and a viewers list for your active stories. Everything goes through the
 * signed-in web session (IgWeb), nothing leaves the browser.
 */

type Mode = 'post' | 'reel' | 'viewers';
type Aspect = 'orig' | '1:1' | '4:5' | '1.91';
type Fit = 'fill' | 'fit';

interface Item {
  file: File;
  kind: 'photo' | 'video';
  url: string;
  bitmap?: ImageBitmap;
  duration?: number;
  width: number;
  height: number;
  tags: PostTag[];
}

const MAX_ITEMS = 20;
const MAX_CAPTION = 2200;
const MAX_TAGS = 30;
const MAX_MENTIONS = 20;
const MAX_COLLABS = 5;
const MAX_REEL_SECONDS = 15 * 60;
const MAX_CAROUSEL_VIDEO = 60;

const COPY = {
  ar: {
    studio: 'استوديو SocialMod',
    menuStory: 'ستوري',
    menuPost: 'منشور / كاروسيل',
    menuReel: 'ريلز',
    menuViewers: 'مشاهدو الستوري',
    menuStoryHint: 'محرر الستوري مع موسيقى وملصقات',
    menuPostHint: 'صورة أو حتى 20 صورة وفيديو',
    menuReelHint: 'فيديو مع موسيقى انستقرام وغلاف',
    menuViewersHint: 'من شاف ستوريك الحالية',
    post: 'منشور',
    reel: 'ريلز',
    viewers: 'المشاهدون',
    close: 'إغلاق',
    drop: 'اسحب الصور والفيديوهات هنا',
    dropReel: 'اسحب فيديو الريلز هنا',
    pick: 'اختر من جهازك',
    addMore: 'إضافة',
    caption: 'اكتب وصفاً…',
    tagPeople: 'الإشارة إلى أشخاص',
    tagHint: 'اختر شخصاً ثم اسحب علامته على الصورة',
    collaborators: 'متعاونون (Collab)',
    collabHint: 'يظهر المنشور في حساباتهم بعد قبول الدعوة',
    location: 'الموقع',
    searchUser: 'ابحث عن حساب…',
    searchPlace: 'ابحث عن مكان…',
    music: 'الموسيقى',
    musicSearch: 'ابحث عن أغنية أو فنان…',
    forYou: 'مقترحة لك',
    noResults: 'لا توجد نتائج',
    cover: 'الغلاف',
    coverHint: 'اختر لقطة الغلاف',
    advanced: 'إعدادات متقدمة',
    hideLikes: 'إخفاء عدد الإعجابات والمشاهدات',
    disableComments: 'إيقاف التعليقات',
    shareToFeed: 'عرض الريلز في شبكة الحساب أيضاً',
    schedule: 'جدولة النشر',
    scheduleHint: 'انستقرام نفسه ينشره في الوقت المحدد، حتى لو كان جهازك مطفأ.',
    aspect: 'المقاس',
    fit: 'احتواء',
    fill: 'ملء',
    original: 'الأصلي',
    share: 'نشر',
    scheduleBtn: 'جدولة',
    uploading: 'جاري الرفع',
    processing: 'انستقرام يعالج الفيديو…',
    publishing: 'جاري النشر…',
    done: 'تم النشر ✓',
    scheduled: 'تمت الجدولة ✓',
    failed: 'فشل النشر',
    remove: 'حذف',
    checkTags: 'تحليل الهاشتاقات',
    tagsNone: 'لا توجد هاشتاقات في الوصف',
    posts: 'منشور',
    hiddenTag: 'محجوب',
    tooMany: (n: number) => `الحد الأقصى ${n}`,
    tooLong: 'الفيديو أطول من المسموح',
    unsupported: 'نوع ملف غير مدعوم',
    reelNeedsVideo: 'الريلز تحتاج فيديو واحد',
    noStories: 'لا توجد لديك ستوري نشطة الآن',
    viewersCount: (n: number) => `${n} مشاهد`,
    loadMore: 'المزيد',
    exportCsv: 'تصدير CSV',
    filter: 'فلترة بالاسم…',
    refresh: 'تحديث',
    discard: 'تجاهل التغييرات وإغلاق الاستوديو؟',
    scheduleInvalid: 'اختر وقتاً بعد 15 دقيقة على الأقل',
    musicOnReel: 'موسيقى أصلية من مكتبة انستقرام تظهر باسمها على الريلز',
    selected: 'المختارة',
    removeMusic: 'إزالة',
    preview: 'استماع',
  },
  en: {
    studio: 'SocialMod Studio',
    menuStory: 'Story',
    menuPost: 'Post / Carousel',
    menuReel: 'Reel',
    menuViewers: 'Story viewers',
    menuStoryHint: 'Story editor with music and stickers',
    menuPostHint: 'One photo, or up to 20 photos and videos',
    menuReelHint: 'Video with Instagram music and a cover',
    menuViewersHint: 'Who watched your current stories',
    post: 'Post',
    reel: 'Reel',
    viewers: 'Viewers',
    close: 'Close',
    drop: 'Drop photos and videos here',
    dropReel: 'Drop your Reel video here',
    pick: 'Choose from computer',
    addMore: 'Add',
    caption: 'Write a caption…',
    tagPeople: 'Tag people',
    tagHint: 'Pick someone, then drag their tag on the photo',
    collaborators: 'Collaborators',
    collabHint: 'The post appears on their profile once they accept',
    location: 'Location',
    searchUser: 'Search accounts…',
    searchPlace: 'Search places…',
    music: 'Music',
    musicSearch: 'Search songs or artists…',
    forYou: 'For you',
    noResults: 'No results',
    cover: 'Cover',
    coverHint: 'Pick the cover frame',
    advanced: 'Advanced settings',
    hideLikes: 'Hide like and view counts',
    disableComments: 'Turn off commenting',
    shareToFeed: 'Also show the Reel in the profile grid',
    schedule: 'Schedule',
    scheduleHint: 'Instagram itself publishes it at that time, even with your computer off.',
    aspect: 'Aspect',
    fit: 'Fit',
    fill: 'Fill',
    original: 'Original',
    share: 'Share',
    scheduleBtn: 'Schedule',
    uploading: 'Uploading',
    processing: 'Instagram is processing the video…',
    publishing: 'Publishing…',
    done: 'Published ✓',
    scheduled: 'Scheduled ✓',
    failed: 'Publishing failed',
    remove: 'Remove',
    checkTags: 'Analyze hashtags',
    tagsNone: 'No hashtags in the caption',
    posts: 'posts',
    hiddenTag: 'restricted',
    tooMany: (n: number) => `Maximum ${n}`,
    tooLong: 'The video is too long',
    unsupported: 'Unsupported file type',
    reelNeedsVideo: 'A Reel needs one video',
    noStories: 'You have no active story right now',
    viewersCount: (n: number) => `${n} viewers`,
    loadMore: 'More',
    exportCsv: 'Export CSV',
    filter: 'Filter by name…',
    refresh: 'Refresh',
    discard: 'Discard changes and close the Studio?',
    scheduleInvalid: 'Pick a time at least 15 minutes from now',
    musicOnReel: 'Licensed Instagram music, credited by name on the Reel',
    selected: 'Selected',
    removeMusic: 'Remove',
    preview: 'Listen',
  },
};
type Copy = (typeof COPY)['en'];

const ASPECTS: Array<[Aspect, string]> = [
  ['orig', ''],
  ['1:1', '1:1'],
  ['4:5', '4:5'],
  ['1.91', '16:9'],
];

export class CreatorStudio {
  private static host: HTMLElement | null = null;
  private static shadow: ShadowRoot | null = null;
  private static root: HTMLElement | null = null;
  private static menu: HTMLElement | null = null;

  private static mode: Mode = 'post';
  private static items: Item[] = [];
  private static active = 0;
  private static aspect: Aspect = 'orig';
  private static fit: Fit = 'fill';
  private static collaborators: UserRef[] = [];
  private static location: PlaceRef | null = null;
  private static track: { ref: TrackRef; audio: TrackAudio } | null = null;
  private static coverTime = 0;
  private static busy = false;
  private static audio: HTMLAudioElement | null = null;

  private static c(): Copy {
    return I18n.isRtl() ? COPY.ar : COPY.en;
  }

  // ───────────────────────── host ─────────────────────────

  private static ensureHost(): void {
    if (this.host?.isConnected) return;
    this.host = document.createElement('div');
    this.host.id = 'socialmod-studio';
    this.host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    this.shadow = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.shadow.appendChild(style);
    (document.body || document.documentElement).appendChild(this.host);
  }

  private static el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  private static btn(cls: string, text: string, on: () => void, html = ''): HTMLButtonElement {
    const b = this.el('button', cls, text);
    b.type = 'button';
    if (html) b.innerHTML = html + (text ? `<span>${escapeHtml(text)}</span>` : '');
    b.addEventListener('click', on);
    return b;
  }

  // ───────────────────────── create menu ─────────────────────────

  /** Popover next to the "+" button: Story / Post / Reel / Viewers. */
  public static toggleMenu(anchor: HTMLElement, openStory: () => void): void {
    this.ensureHost();
    if (this.menu) return this.closeMenu();
    const c = this.c();
    const m = this.el('div', 'menu');
    m.dir = I18n.isRtl() ? 'rtl' : 'ltr';
    const entry = (cls: string, title: string, hint: string, icon: string, run: () => void) => {
      const b = this.btn(`mi ${cls}`, '', () => {
        this.closeMenu();
        run();
      });
      b.innerHTML = `<span class="mi-ico">${icon}</span><span class="mi-txt"><b></b><small></small></span>`;
      b.querySelector('b')!.textContent = title;
      b.querySelector('small')!.textContent = hint;
      m.appendChild(b);
    };
    entry('m-story', c.menuStory, c.menuStoryHint, ICON.plus, openStory);
    entry('m-post', c.menuPost, c.menuPostHint, ICON.image, () => this.open('post'));
    entry('m-reel', c.menuReel, c.menuReelHint, ICON.video, () => this.open('reel'));
    entry('m-view', c.menuViewers, c.menuViewersHint, ICON.search, () => this.open('viewers'));
    const r = anchor.getBoundingClientRect();
    m.style.bottom = `${Math.max(12, window.innerHeight - r.top + 10)}px`;
    m.style.right = `${Math.max(12, window.innerWidth - r.right)}px`;
    this.shadow!.appendChild(m);
    this.menu = m;
    requestAnimationFrame(() => m.classList.add('open'));
    const away = (e: PointerEvent) => {
      if (!e.composedPath().includes(m) && !e.composedPath().includes(anchor)) {
        this.closeMenu();
        document.removeEventListener('pointerdown', away, true);
      }
    };
    document.addEventListener('pointerdown', away, true);
  }

  private static closeMenu(): void {
    const m = this.menu;
    this.menu = null;
    if (!m) return;
    m.classList.remove('open');
    setTimeout(() => m.remove(), 160);
  }

  // ───────────────────────── shell ─────────────────────────

  public static open(mode: Mode): void {
    this.ensureHost();
    if (this.root) this.close(true);
    this.mode = mode;
    this.reset();
    const c = this.c();
    const root = this.el('div', 'ov');
    root.dir = I18n.isRtl() ? 'rtl' : 'ltr';
    root.innerHTML = `
      <div class="win">
        <header class="bar">
          <div class="brand"><span class="logo">${ICON.plus}</span><b></b></div>
          <nav class="tabs"></nav>
          <button type="button" class="x">${ICON.close}</button>
        </header>
        <div class="body"></div>
      </div>`;
    root.querySelector('.brand b')!.textContent = c.studio;
    const tabs = root.querySelector('.tabs')!;
    for (const [m, label] of [['post', c.post], ['reel', c.reel], ['viewers', c.viewers]] as Array<[Mode, string]>) {
      const t = this.btn(`tab${m === mode ? ' on' : ''}`, label, () => {
        if (this.busy || m === this.mode) return;
        if (this.items.length && !window.confirm(c.discard)) return;
        this.open(m);
      });
      tabs.appendChild(t);
    }
    const x = root.querySelector<HTMLButtonElement>('.x')!;
    x.title = c.close;
    x.addEventListener('click', () => this.close());
    root.addEventListener('pointerdown', (e) => {
      if (e.target === root) this.close();
    });
    root.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') this.close();
    });
    // Keep Instagram's own shortcuts away while typing in the Studio
    for (const t of ['keyup', 'keypress'] as const) root.addEventListener(t, (e) => e.stopPropagation());
    this.shadow!.appendChild(root);
    this.root = root;
    requestAnimationFrame(() => root.classList.add('open'));
    this.render();
  }

  public static isOpen(): boolean {
    return !!this.root;
  }

  private static reset(): void {
    for (const it of this.items) URL.revokeObjectURL(it.url);
    this.items = [];
    this.active = 0;
    this.aspect = 'orig';
    this.fit = 'fill';
    this.collaborators = [];
    this.location = null;
    this.track = null;
    this.coverTime = 0;
    this.busy = false;
    this.tagStats = [];
    this.stopAudio();
  }

  private static close(force = false): void {
    if (!this.root) return;
    if (!force) {
      if (this.busy) return;
      if (this.items.length && !window.confirm(this.c().discard)) return;
    }
    const r = this.root;
    this.root = null;
    this.reset();
    r.classList.remove('open');
    setTimeout(() => r.remove(), 180);
  }

  private static body(): HTMLElement {
    return this.root!.querySelector('.body') as HTMLElement;
  }

  private static render(): void {
    if (!this.root) return;
    const body = this.body();
    body.replaceChildren();
    if (this.mode === 'viewers') {
      void this.renderViewers(body);
      return;
    }
    if (!this.items.length) return this.renderDrop(body);
    this.renderComposer(body);
  }

  // ───────────────────────── media intake ─────────────────────────

  private static renderDrop(body: HTMLElement): void {
    const c = this.c();
    const reel = this.mode === 'reel';
    const drop = this.el('div', 'drop');
    drop.innerHTML = `<div class="drop-ico">${reel ? ICON.video : ICON.image}</div>`;
    drop.append(this.el('div', 'drop-title', reel ? c.dropReel : c.drop));
    const input = this.fileInput(!reel, reel ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime');
    drop.append(this.btn('cta', c.pick, () => input.click()), input);
    const err = this.el('div', 'err hidden');
    drop.appendChild(err);
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const files = Array.from((e as DragEvent).dataTransfer?.files || []);
      this.addFiles(files, err);
    });
    body.appendChild(drop);
  }

  private static fileInput(multiple: boolean, accept: string): HTMLInputElement {
    const input = this.el('input', 'hidden');
    input.type = 'file';
    input.multiple = multiple;
    input.accept = accept;
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      input.value = '';
      this.addFiles(files, this.root?.querySelector('.err') as HTMLElement | null);
    });
    return input;
  }

  private static async addFiles(files: File[], err: HTMLElement | null): Promise<void> {
    const c = this.c();
    const say = (t: string) => {
      if (err) {
        err.textContent = t;
        err.classList.toggle('hidden', !t);
      } else if (t) this.toast(t);
    };
    say('');
    const reel = this.mode === 'reel';
    for (const f of files) {
      if (reel && this.items.length) break;
      if (this.items.length >= MAX_ITEMS) {
        say(c.tooMany(MAX_ITEMS));
        break;
      }
      const isImg = StoryUploader.isImage(f);
      const isVid = StoryUploader.isVideo(f);
      if ((reel && !isVid) || (!isImg && !isVid)) {
        say(reel ? c.reelNeedsVideo : c.unsupported);
        continue;
      }
      const url = URL.createObjectURL(f);
      try {
        if (isImg) {
          const bitmap = await createImageBitmap(f);
          this.items.push({ file: f, kind: 'photo', url, bitmap, width: bitmap.width, height: bitmap.height, tags: [] });
        } else {
          const meta = await videoMeta(url);
          const limit = reel ? MAX_REEL_SECONDS : MAX_CAROUSEL_VIDEO;
          if (meta.duration > limit + 0.5) {
            URL.revokeObjectURL(url);
            say(c.tooLong);
            continue;
          }
          this.items.push({ file: f, kind: 'video', url, duration: meta.duration, width: meta.width, height: meta.height, tags: [] });
        }
      } catch {
        URL.revokeObjectURL(url);
        say(c.unsupported);
      }
    }
    if (this.items.length) {
      this.active = Math.min(this.active, this.items.length - 1);
      this.render();
    }
  }

  // ───────────────────────── composer ─────────────────────────

  private static renderComposer(body: HTMLElement): void {
    const reel = this.mode === 'reel';
    const grid = this.el('div', 'grid');
    const left = this.el('section', 'stage-col');
    const right = this.el('section', 'form-col');
    grid.append(left, right);
    body.appendChild(grid);
    this.renderStage(left);
    if (!reel) this.renderStrip(left);
    this.renderForm(right);
  }

  private static aspectValue(it: Item): number {
    const orig = clamp(it.width / it.height, 0.8, 1.91);
    switch (this.aspect) {
      case '1:1':
        return 1;
      case '4:5':
        return 0.8;
      case '1.91':
        return 1.91;
      default:
        return this.items[0] ? clamp(this.items[0].width / this.items[0].height, 0.8, 1.91) : orig;
    }
  }

  private static renderStage(col: HTMLElement): void {
    const c = this.c();
    const it = this.items[this.active];
    const reel = this.mode === 'reel';
    const frame = this.el('div', `frame${reel ? ' reel' : ''}`);
    const ratio = reel ? 9 / 16 : this.aspectValue(it);
    frame.style.aspectRatio = String(ratio);

    if (it.kind === 'photo') {
      const cv = this.el('canvas', 'media');
      const w = 1080;
      const h = Math.round(w / ratio);
      cv.width = w;
      cv.height = h;
      drawCover(cv.getContext('2d')!, it.bitmap!, w, h, this.fit);
      frame.appendChild(cv);
      this.renderTagDots(frame, it);
    } else {
      const v = this.el('video', 'media');
      v.src = it.url;
      v.muted = !!this.track;
      v.loop = true;
      v.playsInline = true;
      v.controls = !reel;
      v.style.objectFit = reel || this.fit === 'fit' ? 'contain' : 'cover';
      v.autoplay = true;
      frame.appendChild(v);
      if (reel) {
        v.addEventListener('loadedmetadata', () => {
          if (this.coverTime) v.currentTime = this.coverTime;
        });
      }
    }
    col.appendChild(frame);

    if (reel) {
      const v = frame.querySelector('video')!;
      const row = this.el('div', 'cover-row');
      row.append(this.el('span', 'lbl', c.cover));
      const r = this.el('input', 'range');
      r.type = 'range';
      r.min = '0';
      r.max = String(Math.max(0.1, (it.duration || 1) - 0.1));
      r.step = '0.05';
      r.value = String(this.coverTime);
      r.title = c.coverHint;
      r.dir = 'ltr';
      r.addEventListener('input', () => {
        this.coverTime = Number(r.value);
        v.pause();
        v.currentTime = this.coverTime;
      });
      row.appendChild(r);
      col.appendChild(row);
      return;
    }

    // Aspect + fit (photos)
    const tools = this.el('div', 'stage-tools');
    for (const [a, label] of ASPECTS) {
      tools.appendChild(
        this.btn(`chip${this.aspect === a ? ' on' : ''}`, label || c.original, () => {
          this.aspect = a;
          this.render();
        })
      );
    }
    tools.appendChild(this.el('span', 'sep'));
    tools.appendChild(
      this.btn('chip', this.fit === 'fill' ? c.fit : c.fill, () => {
        this.fit = this.fit === 'fill' ? 'fit' : 'fill';
        this.render();
      })
    );
    col.appendChild(tools);
  }

  private static renderTagDots(frame: HTMLElement, it: Item): void {
    for (const tag of it.tags) {
      const d = this.el('div', 'tagdot');
      d.style.left = `${tag.x * 100}%`;
      d.style.top = `${tag.y * 100}%`;
      d.append(this.el('span', '', tag.username));
      const x = this.btn('tag-x', '', () => {
        it.tags = it.tags.filter((t) => t !== tag);
        this.render();
      });
      x.innerHTML = ICON.close;
      d.appendChild(x);
      d.addEventListener('pointerdown', (e) => {
        if ((e.target as HTMLElement).closest('.tag-x')) return;
        e.preventDefault();
        d.setPointerCapture(e.pointerId);
        const rect = frame.getBoundingClientRect();
        const move = (ev: PointerEvent) => {
          tag.x = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
          tag.y = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
          d.style.left = `${tag.x * 100}%`;
          d.style.top = `${tag.y * 100}%`;
        };
        const up = () => {
          d.removeEventListener('pointermove', move);
          d.removeEventListener('pointerup', up);
        };
        d.addEventListener('pointermove', move);
        d.addEventListener('pointerup', up);
      });
      frame.appendChild(d);
    }
  }

  private static renderStrip(col: HTMLElement): void {
    const c = this.c();
    const strip = this.el('div', 'strip');
    this.items.forEach((it, i) => {
      const t = this.el('div', `thumb${i === this.active ? ' on' : ''}`);
      t.draggable = true;
      if (it.kind === 'photo') {
        const img = this.el('img');
        img.src = it.url;
        t.appendChild(img);
      } else {
        const v = this.el('video');
        v.src = it.url + '#t=0.1';
        v.muted = true;
        t.appendChild(v);
        t.appendChild(Object.assign(this.el('span', 'badge'), { innerHTML: ICON.video }));
      }
      t.addEventListener('click', () => {
        this.active = i;
        this.render();
      });
      t.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/plain', String(i)));
      t.addEventListener('dragover', (e) => e.preventDefault());
      t.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = Number(e.dataTransfer?.getData('text/plain'));
        if (!Number.isFinite(from) || from === i) return;
        const [moved] = this.items.splice(from, 1);
        this.items.splice(i, 0, moved);
        this.active = i;
        this.render();
      });
      const rm = this.btn('thumb-x', '', () => {
        URL.revokeObjectURL(it.url);
        this.items.splice(i, 1);
        this.active = Math.max(0, Math.min(this.active, this.items.length - 1));
        this.render();
      });
      rm.innerHTML = ICON.close;
      rm.title = c.remove;
      t.appendChild(rm);
      strip.appendChild(t);
    });
    if (this.items.length < MAX_ITEMS) {
      const input = this.fileInput(true, 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime');
      const add = this.btn('thumb add', '', () => input.click());
      add.innerHTML = ICON.plus;
      add.title = c.addMore;
      strip.append(add, input);
    }
    strip.appendChild(this.el('span', 'count', `${this.items.length}/${MAX_ITEMS}`));
    col.appendChild(strip);
  }

  private static section(parent: HTMLElement, title: string, open = true): HTMLElement {
    const d = this.el('details', 'sec');
    d.open = open;
    d.appendChild(this.el('summary', '', title));
    const inner = this.el('div', 'sec-body');
    d.appendChild(inner);
    parent.appendChild(d);
    return inner;
  }

  private static renderForm(col: HTMLElement): void {
    const c = this.c();
    const reel = this.mode === 'reel';

    // Caption + live counters
    const capWrap = this.el('div', 'cap');
    const cap = this.el('textarea', 'caption');
    cap.placeholder = c.caption;
    cap.dir = 'auto';
    cap.maxLength = MAX_CAPTION;
    cap.value = this.captionDraft;
    const counters = this.el('div', 'counters');
    const tagsOut = this.el('div', 'tag-stats');
    for (const t of this.tagStats) tagsOut.appendChild(Object.assign(this.el('span', `tstat ${t.cls}`, t.text), { dir: 'ltr' }));
    const update = () => {
      this.captionDraft = cap.value;
      const tags = hashtags(cap.value);
      const mentions = (cap.value.match(/(^|\s)@[\w.]+/g) || []).length;
      counters.replaceChildren(
        this.counter(`${cap.value.length}/${MAX_CAPTION}`, cap.value.length > MAX_CAPTION),
        this.counter(`# ${tags.length}/${MAX_TAGS}`, tags.length > MAX_TAGS),
        this.counter(`@ ${mentions}/${MAX_MENTIONS}`, mentions > MAX_MENTIONS)
      );
    };
    cap.addEventListener('input', update);
    update();
    const check = this.btn('link', c.checkTags, () => this.analyzeTags(cap.value, tagsOut));
    capWrap.append(cap, counters, check, tagsOut);
    col.appendChild(capWrap);

    // Music (Reels)
    if (reel) this.renderMusic(this.section(col, c.music));

    // People tags (photos)
    const it = this.items[this.active];
    if (!reel && it.kind === 'photo') {
      const sec = this.section(col, `${c.tagPeople}${it.tags.length ? ` · ${it.tags.length}` : ''}`, it.tags.length > 0);
      sec.appendChild(this.el('div', 'hint', c.tagHint));
      this.userPicker(sec, (u) => {
        if (it.tags.some((t) => t.userId === u.id)) return;
        const n = it.tags.length;
        it.tags.push({ userId: u.id, username: u.username, x: 0.5, y: clamp(0.5 + (n % 5) * 0.08 - 0.16, 0.08, 0.92) });
        this.render();
      });
    }

    // Collaborators
    const colSec = this.section(col, `${c.collaborators}${this.collaborators.length ? ` · ${this.collaborators.length}` : ''}`, this.collaborators.length > 0);
    colSec.appendChild(this.el('div', 'hint', c.collabHint));
    const chips = this.el('div', 'chips');
    for (const u of this.collaborators) {
      const ch = this.el('span', 'uchip');
      ch.append(this.avatar(u), this.el('span', '', u.username));
      const x = this.btn('chip-x', '', () => {
        this.collaborators = this.collaborators.filter((v) => v !== u);
        this.render();
      });
      x.innerHTML = ICON.close;
      ch.appendChild(x);
      chips.appendChild(ch);
    }
    colSec.appendChild(chips);
    if (this.collaborators.length < MAX_COLLABS) {
      this.userPicker(colSec, (u) => {
        if (u.id === IgWeb.myId() || this.collaborators.some((v) => v.id === u.id)) return;
        this.collaborators.push(u);
        this.render();
      });
    }

    // Location
    const locSec = this.section(col, `${c.location}${this.location ? ` · ${this.location.name}` : ''}`, !!this.location);
    if (this.location) {
      const ch = this.el('span', 'uchip');
      ch.append(this.el('span', '', this.location.name));
      const x = this.btn('chip-x', '', () => {
        this.location = null;
        this.render();
      });
      x.innerHTML = ICON.close;
      ch.appendChild(x);
      locSec.appendChild(ch);
    } else {
      this.searchBox(locSec, c.searchPlace, (q) => IgWeb.searchPlaces(q), (p, row) => {
        row.append(this.el('b', '', p.name), this.el('small', '', p.address));
      }, (p) => {
        this.location = p;
        this.render();
      });
    }

    // Advanced
    const adv = this.section(col, c.advanced, false);
    adv.append(this.toggle(c.hideLikes, 'hideLikes'), this.toggle(c.disableComments, 'disableComments'));
    if (reel) adv.appendChild(this.toggle(c.shareToFeed, 'shareToFeed'));

    // Schedule + publish
    const foot = this.el('div', 'foot');
    const sch = this.el('label', 'sched');
    const chk = this.el('input');
    chk.type = 'checkbox';
    chk.checked = this.flags.schedule;
    const when = this.el('input', 'when');
    when.type = 'datetime-local';
    when.value = this.flags.when || localInput(Date.now() + 60 * 60 * 1000);
    when.disabled = !chk.checked;
    sch.append(chk, this.el('span', '', c.schedule), when);
    const hint = this.el('div', `hint${chk.checked ? '' : ' hidden'}`, c.scheduleHint);
    const go = this.btn('cta wide', chk.checked ? c.scheduleBtn : c.share, () => this.publish(cap, chk.checked ? when.value : ''));
    chk.addEventListener('change', () => {
      this.flags.schedule = chk.checked;
      when.disabled = !chk.checked;
      hint.classList.toggle('hidden', !chk.checked);
      go.textContent = chk.checked ? c.scheduleBtn : c.share;
    });
    when.addEventListener('change', () => (this.flags.when = when.value));
    const status = this.el('div', 'status hidden');
    status.innerHTML = '<div class="st-text"></div><div class="bar-out"><div class="bar-in"></div></div>';
    foot.append(sch, hint, status, go);
    col.appendChild(foot);
  }

  private static captionDraft = '';
  private static tagStats: Array<{ text: string; cls: string }> = [];
  private static flags = { hideLikes: false, disableComments: false, shareToFeed: true, schedule: false, when: '' };

  private static counter(text: string, over: boolean): HTMLElement {
    return this.el('span', `cnt${over ? ' over' : ''}`, text);
  }

  private static toggle(label: string, key: 'hideLikes' | 'disableComments' | 'shareToFeed'): HTMLElement {
    const l = this.el('label', 'tog');
    const i = this.el('input');
    i.type = 'checkbox';
    i.checked = this.flags[key];
    i.addEventListener('change', () => (this.flags[key] = i.checked));
    l.append(this.el('span', '', label), i, this.el('span', 'sw'));
    return l;
  }

  private static avatar(u: UserRef): HTMLElement {
    const a = this.el('span', 'av');
    if (u.picUrl) {
      const img = this.el('img');
      img.src = u.picUrl;
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      a.appendChild(img);
    } else a.textContent = (u.username || '?').charAt(0).toUpperCase();
    return a;
  }

  /** Debounced search input with a result list. */
  private static searchBox<T>(
    parent: HTMLElement,
    placeholder: string,
    search: (q: string) => Promise<T[]>,
    paint: (item: T, row: HTMLElement) => void,
    pick: (item: T) => void
  ): HTMLInputElement {
    const input = this.el('input', 'field');
    input.placeholder = placeholder;
    input.dir = 'auto';
    input.autocomplete = 'off';
    const list = this.el('div', 'results');
    let timer = 0;
    let seq = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) return list.replaceChildren();
      timer = window.setTimeout(async () => {
        const my = ++seq;
        list.replaceChildren(this.el('div', 'muted', '…'));
        try {
          const found = await search(q);
          if (my !== seq) return;
          list.replaceChildren();
          if (!found.length) list.appendChild(this.el('div', 'muted', this.c().noResults));
          for (const f of found) {
            const row = this.btn('res', '', () => pick(f));
            paint(f, row);
            list.appendChild(row);
          }
        } catch (e: any) {
          if (my === seq) list.replaceChildren(this.el('div', 'err', localizeError(e?.message || String(e), I18n.getLanguage())));
        }
      }, 350);
    });
    parent.append(input, list);
    return input;
  }

  private static userPicker(parent: HTMLElement, pick: (u: UserRef) => void): void {
    this.searchBox(parent, this.c().searchUser, (q) => IgWeb.searchUsers(q), (u, row) => {
      row.classList.add('user');
      const t = this.el('span', 'txt');
      t.append(this.el('b', '', u.username + (u.verified ? ' ✓' : '')), this.el('small', '', u.fullName || ''));
      row.append(this.avatar(u), t);
    }, pick);
  }

  private static async analyzeTags(caption: string, out: HTMLElement): Promise<void> {
    const c = this.c();
    const tags = hashtags(caption).slice(0, MAX_TAGS);
    out.replaceChildren();
    this.tagStats = [];
    if (!tags.length) return void out.appendChild(this.el('div', 'muted', c.tagsNone));
    for (const t of tags) {
      const chip = this.el('span', 'tstat', `#${t} …`);
      chip.dir = 'ltr';
      out.appendChild(chip);
      try {
        const info = await IgWeb.get(`/api/v1/tags/${encodeURIComponent(t)}/info/`);
        const n = Number(info?.media_count) || 0;
        chip.textContent = `#${t} · ${compact(n)} ${c.posts}`;
        chip.classList.add(n > 5_000_000 ? 'huge' : n > 100_000 ? 'big' : n > 1000 ? 'mid' : 'small');
        if (info?.hide_use_hashtag_button) {
          chip.textContent += ` · ${c.hiddenTag}`;
          chip.classList.add('bad');
        }
      } catch {
        chip.textContent = `#${t} · ?`;
      }
      this.tagStats.push({ text: chip.textContent || '', cls: chip.className.replace('tstat', '').trim() });
      await new Promise((r) => setTimeout(r, 350)); // human pace
    }
  }

  // ───────────────────────── reel music ─────────────────────────

  private static stopAudio(): void {
    this.audio?.pause();
    this.audio = null;
  }

  private static renderMusic(sec: HTMLElement): void {
    const c = this.c();
    sec.appendChild(this.el('div', 'hint', c.musicOnReel));
    if (this.track) {
      const row = this.el('div', 'res user sel');
      row.append(this.cover(this.track.ref));
      const t = this.el('span', 'txt');
      t.append(this.el('b', '', this.track.ref.title), this.el('small', '', this.track.ref.artist));
      row.appendChild(t);
      row.appendChild(
        this.btn('chip', c.removeMusic, () => {
          this.track = null;
          this.stopAudio();
          this.render();
        })
      );
      sec.appendChild(row);
      return;
    }
    const list = this.el('div', 'results tall');
    const paint = (tracks: TrackRef[]) => {
      list.replaceChildren();
      if (!tracks.length) list.appendChild(this.el('div', 'muted', c.noResults));
      for (const tr of tracks) {
        const row = this.btn('res user', '', async () => {
          row.classList.add('loading');
          try {
            const audio = await IgWeb.trackAudio(tr);
            this.track = { ref: tr, audio };
            this.stopAudio();
            this.render();
          } catch (e: any) {
            row.classList.remove('loading');
            this.toast(localizeError(e?.message || String(e), I18n.getLanguage()));
          }
        });
        const t = this.el('span', 'txt');
        t.append(this.el('b', '', tr.title), this.el('small', '', `${tr.artist} · ${mmss(tr.durationMs)}`));
        row.append(this.cover(tr), t);
        if (tr.previewUrl) {
          const p = this.el('span', 'play');
          p.innerHTML = ICON.play;
          p.title = c.preview;
          p.addEventListener('click', (e) => {
            e.stopPropagation();
            const same = this.audio?.dataset.id === tr.id;
            this.stopAudio();
            list.querySelectorAll('.play.on').forEach((x) => x.classList.remove('on'));
            if (same) return;
            const a = new Audio(tr.previewUrl);
            a.dataset.id = tr.id;
            a.play().catch(() => {});
            a.onended = () => p.classList.remove('on');
            this.audio = a;
            p.classList.add('on');
          });
          row.appendChild(p);
        }
        list.appendChild(row);
      }
    };
    const input = this.el('input', 'field');
    input.placeholder = c.musicSearch;
    input.dir = 'auto';
    let timer = 0;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const q = input.value.trim();
        list.replaceChildren(this.el('div', 'muted', '…'));
        try {
          paint(q ? (await IgWeb.searchMusic(q)).tracks : (await IgWeb.forYouMusic()).tracks);
        } catch (e: any) {
          list.replaceChildren(this.el('div', 'err', localizeError(e?.message || String(e), I18n.getLanguage())));
        }
      }, 350);
    });
    sec.append(input, list);
    list.appendChild(this.el('div', 'muted', '…'));
    IgWeb.forYouMusic()
      .then((r) => {
        if (!input.value.trim()) paint(r.tracks);
      })
      .catch((e) => list.replaceChildren(this.el('div', 'err', localizeError(e?.message || String(e), I18n.getLanguage()))));
  }

  private static cover(t: TrackRef): HTMLElement {
    const s = this.el('span', 'av sq');
    if (t.coverUrl) {
      const img = this.el('img');
      img.src = t.coverUrl;
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      s.appendChild(img);
    } else s.innerHTML = ICON.music;
    return s;
  }

  // ───────────────────────── publish ─────────────────────────

  private static setStatus(text: string, pct?: number, ok = false): void {
    const st = this.root?.querySelector<HTMLElement>('.status');
    if (!st) return;
    st.classList.remove('hidden', 'ok', 'bad');
    if (ok) st.classList.add('ok');
    st.querySelector('.st-text')!.textContent = text;
    const bar = st.querySelector<HTMLElement>('.bar-out')!;
    bar.classList.toggle('hidden', pct === undefined);
    st.querySelector<HTMLElement>('.bar-in')!.style.width = `${pct ?? 0}%`;
  }

  private static async publish(cap: HTMLTextAreaElement, when: string): Promise<void> {
    if (this.busy || !this.items.length) return;
    const c = this.c();
    let scheduleAt: number | null = null;
    if (when) {
      const t = new Date(when).getTime();
      if (!Number.isFinite(t) || t < Date.now() + 14 * 60 * 1000) return this.toast(c.scheduleInvalid);
      scheduleAt = Math.floor(t / 1000);
    }
    const caption = cap.value;
    if (caption.length > MAX_CAPTION || hashtags(caption).length > MAX_TAGS) return this.toast(c.tooMany(hashtags(caption).length > MAX_TAGS ? MAX_TAGS : MAX_CAPTION));

    this.busy = true;
    this.root?.querySelectorAll<HTMLButtonElement>('.cta, .tab').forEach((b) => (b.disabled = true));
    this.stopAudio();
    const opts = {
      caption,
      hideLikes: this.flags.hideLikes,
      disableComments: this.flags.disableComments,
      location: this.location,
      collaborators: this.collaborators,
      scheduleAt,
    };
    const total = this.items.length;
    const progress = (i: number) => (p: number) => this.setStatus(`${c.uploading} ${total > 1 ? `${i + 1}/${total} · ` : ''}${p}%`, Math.round(((i + p / 100) / total) * 100));
    const wait = () => this.setStatus(c.processing, 100);

    try {
      if (this.mode === 'reel') {
        const it = this.items[0];
        const cover = await frameAt(it.url, this.coverTime);
        const media = await IgWeb.uploadVideo(it.file, cover, { width: it.width, height: it.height, duration: it.duration || 0 }, 'reel', progress(0));
        this.setStatus(c.publishing, 100);
        await IgWeb.configureReel(media, { ...opts, shareToFeed: this.flags.shareToFeed, track: this.track?.audio || null }, wait);
      } else if (total === 1 && this.items[0].kind === 'video') {
        // Instagram publishes single feed videos as Reels shown in the grid
        const it = this.items[0];
        const cover = await frameAt(it.url, 0.1);
        const media = await IgWeb.uploadVideo(it.file, cover, { width: it.width, height: it.height, duration: it.duration || 0 }, 'reel', progress(0));
        this.setStatus(c.publishing, 100);
        await IgWeb.configureReel(media, { ...opts, shareToFeed: true }, wait);
      } else if (total === 1) {
        const it = this.items[0];
        const { blob, width, height } = await renderPhoto(it.bitmap!, this.aspectValue(it), this.fit);
        const media = await IgWeb.uploadPhoto(blob, { width, height }, { onPercent: progress(0) });
        this.setStatus(c.publishing, 100);
        await IgWeb.configurePhoto(media, opts, it.tags);
      } else {
        const children: Array<{ media: UploadedMedia; tags?: PostTag[] }> = [];
        for (let i = 0; i < total; i++) {
          const it = this.items[i];
          if (it.kind === 'photo') {
            const { blob, width, height } = await renderPhoto(it.bitmap!, this.aspectValue(it), this.fit);
            children.push({ media: await IgWeb.uploadPhoto(blob, { width, height }, { onPercent: progress(i) }), tags: it.tags });
          } else {
            const cover = await frameAt(it.url, 0.1);
            children.push({ media: await IgWeb.uploadVideo(it.file, cover, { width: it.width, height: it.height, duration: it.duration || 0 }, 'carousel', progress(i)) });
          }
        }
        this.setStatus(c.publishing, 100);
        await IgWeb.configureCarousel(children, opts, wait);
      }
      this.setStatus(scheduleAt ? c.scheduled : c.done, 100, true);
      this.captionDraft = '';
      this.busy = false;
      setTimeout(() => this.close(true), 1800);
    } catch (e: any) {
      this.busy = false;
      this.root?.querySelectorAll<HTMLButtonElement>('.cta, .tab').forEach((b) => (b.disabled = false));
      const msg = localizeError(e instanceof IgError || e instanceof Error ? e.message : String(e), I18n.getLanguage());
      this.setStatus(`${c.failed}: ${msg}`);
      this.root?.querySelector('.status')?.classList.add('bad');
    }
  }

  // ───────────────────────── story viewers ─────────────────────────

  private static async renderViewers(body: HTMLElement): Promise<void> {
    const c = this.c();
    const wrap = this.el('div', 'viewers');
    const head = this.el('div', 'v-head');
    const refresh = this.btn('chip', c.refresh, () => this.render());
    head.appendChild(refresh);
    const stories = this.el('div', 'v-stories');
    const list = this.el('div', 'v-list');
    wrap.append(head, stories, list);
    body.appendChild(wrap);
    stories.appendChild(this.el('div', 'muted', '…'));
    try {
      const mine = await IgWeb.myStories();
      stories.replaceChildren();
      if (!mine.length) return void stories.appendChild(this.el('div', 'empty', c.noStories));
      mine.forEach((s, i) => {
        const b = this.btn(`v-story${i === 0 ? ' on' : ''}`, '', () => {
          stories.querySelectorAll('.v-story').forEach((x) => x.classList.remove('on'));
          b.classList.add('on');
          this.loadViewers(s.pk, list);
        });
        if (s.thumb) {
          const img = this.el('img');
          img.src = s.thumb;
          img.referrerPolicy = 'no-referrer';
          b.appendChild(img);
        }
        b.appendChild(this.el('span', 'v-time', timeAgo(s.takenAt)));
        if (s.viewers !== undefined) b.appendChild(this.el('span', 'v-n', String(s.viewers)));
        stories.appendChild(b);
      });
      this.loadViewers(mine[0].pk, list);
    } catch (e: any) {
      stories.replaceChildren(this.el('div', 'err', localizeError(e?.message || String(e), I18n.getLanguage())));
    }
  }

  private static async loadViewers(pk: string, list: HTMLElement): Promise<void> {
    const c = this.c();
    list.replaceChildren(this.el('div', 'muted', '…'));
    const all: UserRef[] = [];
    let next: string | undefined;
    let count = 0;
    const tools = this.el('div', 'v-tools');
    const filter = this.el('input', 'field');
    filter.placeholder = c.filter;
    const csv = this.btn('chip', c.exportCsv, () => {
      const rows = [['username', 'full_name', 'id'], ...all.map((u) => [u.username, u.fullName || '', u.id])];
      const text = rows.map((r) => r.map(csvCell).join(',')).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
      a.download = `story_viewers_${pk}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
    const title = this.el('div', 'v-title');
    tools.append(title, filter, csv);
    const rows = this.el('div', 'v-rows');
    const more = this.btn('chip more hidden', c.loadMore, () => page());
    const paint = () => {
      const q = filter.value.trim().toLowerCase();
      rows.replaceChildren();
      for (const u of all) {
        if (q && !`${u.username} ${u.fullName || ''}`.toLowerCase().includes(q)) continue;
        const a = this.el('a', 'res user');
        a.href = `/${u.username}/`;
        a.target = '_blank';
        const t = this.el('span', 'txt');
        t.append(this.el('b', '', u.username + (u.verified ? ' ✓' : '')), this.el('small', '', u.fullName || ''));
        a.append(this.avatar(u), t);
        rows.appendChild(a);
      }
      title.textContent = c.viewersCount(count || all.length);
    };
    filter.addEventListener('input', paint);
    const page = async () => {
      more.disabled = true;
      try {
        const r = await IgWeb.storyViewers(pk, next);
        all.push(...r.users);
        count = r.count;
        next = r.next;
        paint();
      } catch (e: any) {
        rows.appendChild(this.el('div', 'err', localizeError(e?.message || String(e), I18n.getLanguage())));
      }
      more.disabled = false;
      more.classList.toggle('hidden', !next);
    };
    list.replaceChildren(tools, rows, more);
    await page();
  }

  // ───────────────────────── misc ─────────────────────────

  private static toast(text: string): void {
    if (!this.shadow) return;
    const t = this.el('div', 'toast', text);
    this.shadow.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.remove(), 300);
    }, 2600);
  }
}

// ───────────────────────── helpers ─────────────────────────

/** CSV cell, neutralizing spreadsheet formulas (names are user-controlled). */
function csvCell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function clamp(n: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, n));
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

function hashtags(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/#([\p{L}\p{N}_]+)/gu)) out.add(m[1].toLowerCase());
  return [...out];
}

function compact(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

function mmss(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function timeAgo(ts: number): string {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  const ar = I18n.isRtl();
  if (m < 60) return ar ? `${m} د` : `${m}m`;
  return ar ? `${Math.round(m / 60)} س` : `${Math.round(m / 60)}h`;
}

function localInput(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function drawCover(ctx: CanvasRenderingContext2D, src: ImageBitmap, w: number, h: number, fit: Fit): void {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  const s = fit === 'fill' ? Math.max(w / src.width, h / src.height) : Math.min(w / src.width, h / src.height);
  const dw = src.width * s;
  const dh = src.height * s;
  if (fit === 'fit') {
    // Soft blurred backdrop instead of flat bars
    ctx.save();
    ctx.filter = 'blur(40px) brightness(0.85)';
    const cs = Math.max(w / src.width, h / src.height) * 1.1;
    ctx.drawImage(src, (w - src.width * cs) / 2, (h - src.height * cs) / 2, src.width * cs, src.height * cs);
    ctx.restore();
  }
  ctx.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

export async function renderPhoto(src: ImageBitmap, aspect: number, fit: Fit): Promise<{ blob: Blob; width: number; height: number }> {
  const width = 1440;
  const height = Math.round(width / aspect);
  const cv = document.createElement('canvas');
  cv.width = width;
  cv.height = height;
  drawCover(cv.getContext('2d')!, src, width, height, fit);
  const blob = await new Promise<Blob>((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.92));
  return { blob, width, height };
}

export function videoMeta(url: string): Promise<{ width: number; height: number; duration: number }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.src = url;
    const t = setTimeout(() => reject(new Error('timeout')), 15000);
    v.onloadedmetadata = () => {
      clearTimeout(t);
      if (!v.videoWidth || !Number.isFinite(v.duration)) return reject(new Error('bad video'));
      resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
    };
    v.onerror = () => {
      clearTimeout(t);
      reject(new Error('bad video'));
    };
  });
}

/** JPEG of the frame at `time` seconds (video cover). */
export async function frameAt(url: string, time: number): Promise<Blob> {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  await new Promise<void>((res, rej) => {
    v.onloadeddata = () => res();
    v.onerror = () => rej(new Error('Could not read the video.'));
  });
  await new Promise<void>((res) => {
    v.onseeked = () => res();
    setTimeout(res, 3000);
    v.currentTime = Math.min(Math.max(0.05, time), Math.max(0.05, v.duration - 0.05));
  });
  const cv = document.createElement('canvas');
  cv.width = v.videoWidth;
  cv.height = v.videoHeight;
  cv.getContext('2d')!.drawImage(v, 0, 0);
  v.removeAttribute('src');
  v.load();
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('cover failed'))), 'image/jpeg', 0.9));
}

const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Tahoma, system-ui, sans-serif; }
  .hidden { display: none !important; }
  button { font: inherit; color: inherit; cursor: pointer; }
  button:disabled { opacity: .45; cursor: default; }
  :focus-visible { outline: 2px solid #8b7bff; outline-offset: 2px; }
  svg { width: 18px; height: 18px; }

  /* create menu */
  .menu { position: fixed; pointer-events: auto; width: 292px; padding: 8px; border-radius: 18px;
    background: rgba(20,20,26,.94); border: 1px solid rgba(255,255,255,.1); color: #f4f4f7;
    backdrop-filter: blur(22px) saturate(1.4); -webkit-backdrop-filter: blur(22px) saturate(1.4);
    box-shadow: 0 24px 60px rgba(0,0,0,.5); opacity: 0; transform: translateY(8px) scale(.98); transform-origin: bottom right;
    transition: opacity .16s ease, transform .18s cubic-bezier(.2,.8,.2,1); }
  .menu.open { opacity: 1; transform: none; }
  .mi { display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px; border: none; background: none; border-radius: 12px; text-align: start; }
  .mi:hover { background: rgba(255,255,255,.07); }
  .mi-ico { width: 38px; height: 38px; border-radius: 11px; display: inline-flex; align-items: center; justify-content: center; flex: none;
    background: linear-gradient(135deg,#7b61ff,#e8458b); color: #fff; }
  .m-post .mi-ico { background: linear-gradient(135deg,#2fb4ff,#7b61ff); }
  .m-reel .mi-ico { background: linear-gradient(135deg,#ff7a45,#e8458b); }
  .m-view .mi-ico { background: linear-gradient(135deg,#22c58b,#2fb4ff); }
  .mi-txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .mi-txt b { font-size: 14px; font-weight: 600; }
  .mi-txt small { font-size: 12px; color: #9a9aa6; }

  /* window */
  .ov { position: fixed; inset: 0; pointer-events: auto; display: flex; align-items: center; justify-content: center;
    background: rgba(6,6,9,.72); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); opacity: 0; transition: opacity .18s ease; color: #f4f4f7; font-size: 14px; }
  .ov.open { opacity: 1; }
  .win { width: min(1120px, calc(100vw - 32px)); height: min(760px, calc(100vh - 32px)); display: flex; flex-direction: column;
    background: #121217; border: 1px solid rgba(255,255,255,.09); border-radius: 22px; overflow: hidden;
    box-shadow: 0 40px 120px rgba(0,0,0,.6); transform: translateY(10px) scale(.985); transition: transform .22s cubic-bezier(.2,.8,.2,1); }
  .ov.open .win { transform: none; }
  .bar { display: flex; align-items: center; gap: 16px; padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,.07); }
  .brand { display: flex; align-items: center; gap: 10px; font-size: 15px; white-space: nowrap; }
  .logo { width: 28px; height: 28px; border-radius: 9px; display: inline-flex; align-items: center; justify-content: center; background: linear-gradient(135deg,#7b61ff,#e8458b); color: #fff; }
  .logo svg { width: 16px; height: 16px; }
  .tabs { display: flex; gap: 4px; margin-inline: auto; padding: 4px; border-radius: 12px; background: rgba(255,255,255,.05); }
  .tab { border: none; background: none; padding: 7px 16px; border-radius: 9px; font-weight: 600; color: #a7a7b3; }
  .tab.on { background: #f4f4f7; color: #111; }
  .x { width: 34px; height: 34px; border-radius: 50%; border: none; background: rgba(255,255,255,.07); display: inline-flex; align-items: center; justify-content: center; }
  .x:hover { background: rgba(255,255,255,.14); }
  .body { flex: 1; min-height: 0; display: flex; }

  /* drop */
  .drop { margin: auto; width: min(560px, 90%); padding: 48px 32px; border-radius: 22px; border: 1.5px dashed rgba(255,255,255,.18);
    display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center; transition: border-color .15s, background .15s; }
  .drop.over { border-color: #8b7bff; background: rgba(139,123,255,.08); }
  .drop-ico { width: 64px; height: 64px; border-radius: 20px; display: flex; align-items: center; justify-content: center; background: rgba(255,255,255,.06); }
  .drop-ico svg { width: 30px; height: 30px; }
  .drop-title { font-size: 18px; font-weight: 600; }
  .cta { border: none; padding: 11px 22px; border-radius: 12px; font-weight: 700; color: #fff;
    background: linear-gradient(135deg,#7b61ff,#e8458b); box-shadow: 0 8px 24px rgba(232,69,139,.25); transition: transform .12s, filter .12s; }
  .cta:hover:not(:disabled) { filter: brightness(1.08); transform: translateY(-1px); }
  .cta.wide { width: 100%; padding: 13px; font-size: 15px; }

  /* composer */
  .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0,1.25fr) minmax(340px,1fr); }
  .stage-col { min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 18px; background: #0b0b0e; }
  .frame { position: relative; max-width: 100%; max-height: calc(100% - 120px); width: auto; height: 100%; border-radius: 6px; overflow: hidden; background: #000; }
  .frame.reel { border-radius: 14px; max-height: calc(100% - 60px); }
  .media { display: block; width: 100%; height: 100%; object-fit: cover; }
  .stage-tools, .cover-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: center; }
  .cover-row { width: min(420px, 100%); }
  .cover-row .lbl { font-size: 12px; color: #a7a7b3; }
  .range { flex: 1; accent-color: #e8458b; }
  .sep { width: 1px; height: 20px; background: rgba(255,255,255,.12); margin: 0 4px; }
  .chip { border: 1px solid rgba(255,255,255,.14); background: transparent; padding: 6px 12px; border-radius: 999px; font-size: 13px; }
  .chip:hover { background: rgba(255,255,255,.06); }
  .chip.on { background: #f4f4f7; color: #111; border-color: #f4f4f7; }
  .tagdot { position: absolute; transform: translate(-50%, -50%); display: inline-flex; align-items: center; gap: 4px; padding: 5px 6px 5px 10px;
    border-radius: 8px; background: rgba(0,0,0,.78); color: #fff; font-size: 12px; font-weight: 600; cursor: grab; touch-action: none; user-select: none; white-space: nowrap; }
  .tagdot::before { content: ''; position: absolute; left: 50%; top: -5px; transform: translateX(-50%); border: 5px solid transparent; border-top: 0; border-bottom-color: rgba(0,0,0,.78); }
  .tag-x { width: 18px; height: 18px; border: none; background: rgba(255,255,255,.15); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; padding: 0; }
  .tag-x svg { width: 10px; height: 10px; }
  .strip { display: flex; gap: 8px; align-items: center; max-width: 100%; overflow-x: auto; padding: 4px; }
  .thumb { position: relative; width: 58px; height: 58px; border-radius: 10px; overflow: hidden; flex: none; border: 2px solid transparent; background: #1d1d24; cursor: pointer; padding: 0; }
  .thumb.on { border-color: #e8458b; }
  .thumb img, .thumb video { width: 100%; height: 100%; object-fit: cover; display: block; pointer-events: none; }
  .thumb.add { display: inline-flex; align-items: center; justify-content: center; border: 1.5px dashed rgba(255,255,255,.2); color: #c9c9d3; }
  .badge { position: absolute; left: 4px; bottom: 4px; color: #fff; filter: drop-shadow(0 1px 2px rgba(0,0,0,.8)); }
  .badge svg { width: 14px; height: 14px; }
  .thumb-x { position: absolute; top: 3px; right: 3px; width: 18px; height: 18px; border: none; border-radius: 50%; background: rgba(0,0,0,.7); display: none; align-items: center; justify-content: center; padding: 0; }
  .thumb:hover .thumb-x { display: inline-flex; }
  .thumb-x svg { width: 10px; height: 10px; }
  .count { font-size: 12px; color: #8a8a96; padding: 0 6px; }

  .form-col { min-height: 0; overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 10px; border-inline-start: 1px solid rgba(255,255,255,.07); }
  .cap { display: flex; flex-direction: column; gap: 6px; }
  .caption { width: 100%; min-height: 128px; resize: vertical; padding: 12px; border-radius: 14px; border: 1px solid rgba(255,255,255,.1); background: #191920; color: inherit; font: inherit; line-height: 1.5; }
  .counters { display: flex; gap: 6px; }
  .cnt { font-size: 11.5px; padding: 3px 8px; border-radius: 999px; background: rgba(255,255,255,.06); color: #a7a7b3; }
  .cnt.over { background: rgba(255,80,80,.18); color: #ff8a8a; }
  .link { align-self: flex-start; border: none; background: none; color: #a99cff; font-size: 13px; padding: 2px 0; }
  .tag-stats { display: flex; flex-wrap: wrap; gap: 6px; }
  .tstat { font-size: 12px; padding: 4px 9px; border-radius: 999px; background: rgba(255,255,255,.06); }
  .tstat.small { color: #8fd18f; } .tstat.mid { color: #b5e37a; } .tstat.big { color: #ffd166; } .tstat.huge { color: #ff9f6e; } .tstat.bad { color: #ff7b7b; }
  .sec { border: 1px solid rgba(255,255,255,.08); border-radius: 14px; background: #16161c; }
  .sec > summary { list-style: none; cursor: pointer; padding: 12px 14px; font-weight: 600; display: flex; justify-content: space-between; }
  .sec > summary::-webkit-details-marker { display: none; }
  .sec > summary::after { content: '›'; transform: rotate(90deg); transition: transform .15s; color: #8a8a96; }
  .sec[open] > summary::after { transform: rotate(-90deg); }
  .sec-body { padding: 0 14px 14px; display: flex; flex-direction: column; gap: 8px; }
  .hint { font-size: 12px; color: #8a8a96; line-height: 1.45; }
  .field { width: 100%; padding: 10px 12px; border-radius: 11px; border: 1px solid rgba(255,255,255,.1); background: #1d1d25; color: inherit; font: inherit; }
  .results { display: flex; flex-direction: column; gap: 2px; max-height: 220px; overflow-y: auto; }
  .results.tall { max-height: 300px; }
  .res { display: flex; align-items: center; gap: 10px; padding: 7px 8px; border: none; background: none; border-radius: 10px; text-align: start; color: inherit; text-decoration: none; }
  .res:hover { background: rgba(255,255,255,.06); }
  .res.loading { opacity: .5; }
  .res.sel { background: rgba(139,123,255,.12); }
  .res b, .res small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .res small { color: #8a8a96; font-size: 12px; }
  .res:not(.user) { flex-direction: column; align-items: flex-start; gap: 1px; }
  .txt { flex: 1; min-width: 0; }
  .av { width: 34px; height: 34px; border-radius: 50%; overflow: hidden; flex: none; background: #2a2a33; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; }
  .av.sq { border-radius: 8px; width: 40px; height: 40px; }
  .av img { width: 100%; height: 100%; object-fit: cover; }
  .play { width: 32px; height: 32px; border-radius: 50%; flex: none; display: inline-flex; align-items: center; justify-content: center; background: rgba(255,255,255,.09); }
  .play.on { background: linear-gradient(135deg,#7b61ff,#e8458b); }
  .play svg { width: 13px; height: 13px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .uchip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 6px 4px 4px; border-radius: 999px; background: rgba(255,255,255,.08); font-size: 13px; }
  .uchip .av { width: 24px; height: 24px; font-size: 11px; }
  .chip-x { width: 20px; height: 20px; border: none; border-radius: 50%; background: rgba(255,255,255,.1); display: inline-flex; align-items: center; justify-content: center; padding: 0; }
  .chip-x svg { width: 10px; height: 10px; }
  .tog { display: flex; align-items: center; justify-content: space-between; gap: 10px; cursor: pointer; padding: 4px 0; }
  .tog input { display: none; }
  .tog .sw { width: 40px; height: 24px; border-radius: 999px; background: #34343e; position: relative; flex: none; transition: background .15s; }
  .tog .sw::after { content: ''; position: absolute; top: 3px; inset-inline-start: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; transition: transform .18s; }
  .tog input:checked + .sw { background: #7b61ff; }
  .tog input:checked + .sw::after { transform: translateX(16px); }
  [dir="rtl"] .tog input:checked + .sw::after { transform: translateX(-16px); }
  .foot { margin-top: auto; position: sticky; bottom: -16px; padding: 12px 0 4px; background: linear-gradient(transparent, #121217 22%); display: flex; flex-direction: column; gap: 8px; }
  .sched { display: flex; align-items: center; gap: 8px; font-weight: 600; }
  .sched input[type=checkbox] { accent-color: #7b61ff; width: 16px; height: 16px; }
  .when { margin-inline-start: auto; padding: 7px 10px; border-radius: 10px; border: 1px solid rgba(255,255,255,.12); background: #1d1d25; color: inherit; font: inherit; color-scheme: dark; }
  .when:disabled { opacity: .4; }
  .status { padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.05); font-size: 13px; display: flex; flex-direction: column; gap: 8px; }
  .status.ok { background: rgba(34,197,139,.14); color: #6ee7b7; }
  .status.bad { background: rgba(255,80,80,.12); color: #ff9a9a; }
  .bar-out { height: 5px; border-radius: 999px; background: rgba(255,255,255,.08); overflow: hidden; }
  .bar-in { height: 100%; width: 0; background: linear-gradient(90deg,#7b61ff,#e8458b); transition: width .2s; }
  .muted { color: #8a8a96; font-size: 13px; padding: 6px 2px; }
  .err { color: #ff8a8a; font-size: 13px; padding: 4px 2px; }

  /* viewers */
  .viewers { flex: 1; min-height: 0; display: grid; grid-template-columns: 220px 1fr; grid-template-rows: auto 1fr; }
  .v-head { grid-column: 1 / -1; padding: 12px 16px; display: flex; justify-content: flex-end; border-bottom: 1px solid rgba(255,255,255,.06); }
  .v-stories { overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; border-inline-end: 1px solid rgba(255,255,255,.07); }
  .v-story { position: relative; width: 100%; aspect-ratio: 9/16; border-radius: 12px; overflow: hidden; border: 2px solid transparent; padding: 0; background: #1d1d24; flex: none; }
  .v-story.on { border-color: #e8458b; }
  .v-story img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .v-time, .v-n { position: absolute; bottom: 6px; padding: 2px 7px; border-radius: 999px; background: rgba(0,0,0,.7); font-size: 11px; }
  .v-time { left: 6px; } .v-n { right: 6px; }
  .v-list { min-height: 0; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 8px; }
  .v-tools { display: flex; gap: 8px; align-items: center; }
  .v-title { font-weight: 700; font-size: 16px; white-space: nowrap; }
  .v-tools .field { flex: 1; }
  .v-rows { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 4px; }
  .more { align-self: center; }
  .empty { color: #a7a7b3; padding: 24px 8px; text-align: center; }

  .toast { position: fixed; left: 50%; bottom: 32px; transform: translate(-50%, 12px); padding: 10px 16px; border-radius: 12px; pointer-events: none;
    background: rgba(20,20,26,.95); color: #f4f4f7; border: 1px solid rgba(255,255,255,.1); font-size: 13px; opacity: 0; transition: opacity .2s, transform .2s; }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }

  @media (max-width: 860px) {
    .grid { grid-template-columns: 1fr; overflow-y: auto; }
    .stage-col { min-height: 420px; }
    .viewers { grid-template-columns: 1fr; }
    .v-stories { flex-direction: row; overflow-x: auto; }
    .v-story { width: 90px; }
  }
  @media (prefers-reduced-motion: reduce) { .menu, .ov, .win { transition: none; } }
`;
