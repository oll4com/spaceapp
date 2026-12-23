import { registerRoomPlaybackTarget } from "../room-agent/room-playback-control.js";
import { Captions, Check, ChevronLeft, ChevronRight, Download, Home, Music2, Pause, Play, Plus, Settings, Sparkles, Users, X, Youtube } from "../ui-theme/app-icons.js";
import { YouTubeSettingsCard } from "./YouTubeSummarySettingsCard.js";
import { ChatCopyButton } from "../agent-pane/ChatMarkdown.js";
import { googleSignInTarget, type YouTubeAccounts } from "./youtube-accounts.js";
import { GoogleAccountMenuItems, selectedAccountSummary } from "./GoogleAccountMenuItems.js";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { agentFilesFolderLabel, type Pane, type UserLink, type VideoAsset } from '@space/contracts';
import { api } from '../../api.js';
import type { UiTheme } from '../../ui-theme.js';
import { isBrowserHostAway } from "./browser-status.js";
import { takeYouTubeBrowseIntent } from "./youtube-browse-intent.js";
import { ManagedYouTubeBrowser } from './ManagedYouTubeBrowser.js';
import { YouTubeNativePlayer, type YouTubeNativePlayerHandle } from './YouTubeNativePlayer.js';
import { parseYouTubePlayback, validYouTubePlayback, youtubePlaybackUrl, type YouTubePlayback } from './youtube-playback.js';
import { USER_LINKS_UPDATED_EVENT } from "../user-links/UserLinks.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

interface YouTubePaneProps {
  pane: Pane;
  agentNumber: number;
  observerOnly?: boolean;
  uiTheme?: UiTheme;
  toolbarHidden?: boolean;
  onVideoTitleChange?: (title: string) => void;
  // Float and restore live in the pane's titlebar; PaneCard still passes these.
  isFloating?: boolean;
  onToggleFloat?: () => void;
}

export function YouTubePane(props: YouTubePaneProps) {
  const { pane, observerOnly = false, toolbarHidden = false, onVideoTitleChange } = props;
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;
  // Callbacks outlive the render that made them, so `t` reads the language through a ref.
  const t = (text: string, vars?: Record<string, string | number>) => uiText(languageRef.current, text, vars);
  const [accounts, setAccounts] = useState<YouTubeAccounts | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountSwitching, setAccountSwitching] = useState(false);
  const [accountRevision, setAccountRevision] = useState(0);
  const hostAway = useRef(false);
  const accountButton = useRef<HTMLButtonElement | null>(null);
  const accountMenu = useRef<HTMLDivElement | null>(null);
  const [accountPosition, setAccountPosition] = useState({ left: 8, top: 8, maxHeight: 320 });

  useEffect(() => {
    if (toolbarHidden || pane.isMinimized || pane.isClosed) setAccountMenuOpen(false);
  }, [toolbarHidden, pane.isMinimized, pane.isClosed]);

  useLayoutEffect(() => {
    if (!accountMenuOpen) return;
    const place = () => {
      const button = accountButton.current;
      if (!button) { setAccountMenuOpen(false); return; }
      const box = button.getBoundingClientRect();
      const width = Math.min(300, window.innerWidth - 16);
      const height = Math.min(accountMenu.current?.scrollHeight || 320, window.innerHeight - 16);
      const below = window.innerHeight - box.bottom - 14;
      const top = below >= height || below >= box.top - 14 ? box.bottom + 6 : Math.max(8, box.top - height - 6);
      setAccountPosition({ left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)), top,
        maxHeight: Math.max(60, window.innerHeight - top - 8) });
    };
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !accountMenu.current?.contains(event.target) && !accountButton.current?.contains(event.target)) setAccountMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      setAccountMenuOpen(false); accountButton.current?.focus();
    };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Node) || !accountMenu.current?.contains(event.target)) setAccountMenuOpen(false);
    };
    place();
    accountMenu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', scroll, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (!accountButton.current?.getClientRects().length) setAccountMenuOpen(false);
      else place();
    });
    if (accountButton.current) observer?.observe(accountButton.current);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', scroll, true);
      observer?.disconnect();
    };
  }, [accountMenuOpen]);
  const [mode, setMode] = useState<'loading' | 'browse' | 'player'>('loading');
  const [initial, setInitial] = useState<YouTubePlayback | null>(null);
  const [playerRevision, setPlayerRevision] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const playerRef = useRef<YouTubeNativePlayerHandle | null>(null);
  const [targetUrl, setTargetUrl] = useState<string | undefined>();
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setSaveState] = useState('');
  const [reload, setReload] = useState(0);
  const latest = useRef<YouTubePlayback | null>(null);
  const localKey = useRef<string | null>(null);
  const queuedSave = useRef<YouTubePlayback | null>(null);
  const saving = useRef(false);
  const saveGeneration = useRef(0);
  const mounted = useRef(true);

  const [playlists, setPlaylists] = useState<UserLink[]>([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('');
  const [currentVideo, setCurrentVideo] = useState<{ videoId: string; title: string } | null>(null);
  const [addingToPlaylist, setAddingToPlaylist] = useState(false);
  const addingToPlaylistRef = useRef(false);
  const [addedVideoId, setAddedVideoId] = useState<string | null>(null);
  type AiKind = 'summary' | 'transcript';
  const [aiText, setAiText] = useState<{ kind: AiKind; title: string; text: string; model: string } | null>(null);
  const [aiBusy, setAiBusy] = useState<AiKind | null>(null);
  /** The Download into the Video library: running, then the saved source. */
  const [download, setDownload] = useState<{ title: string; asset: VideoAsset | null; folder?: string | null } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [toolbarCompact, setToolbarCompact] = useState(false);
  const labelledToolbarWidth = useRef(0);
  /** The video the player showed when Browse YouTube opened its page: that page does not switch straight back. */
  const browseFromVideoId = useRef<string | null>(null);

  useEffect(() => {
    onVideoTitleChange?.(mode === 'player' ? currentVideo?.title ?? '' : '');
    if (mode === 'player' && currentVideo?.title && currentVideo.title.trim()) {
      const newTitle = currentVideo.title.trim();
      if (newTitle !== pane.title && typeof api.updatePane === 'function') {
        api.updatePane(pane.id, { title: newTitle.slice(0, 100) }).catch(() => {});
      }
    }
  }, [mode, currentVideo?.title, onVideoTitleChange, pane.id, pane.title]);

  async function addToPlaylist() {
    if (observerOnly || mode !== 'player' || addingToPlaylistRef.current) return;
    // Read the player at click time: autoplay may have just advanced the video.
    const video = playerRef.current?.currentVideo() ?? currentVideo;
    if (!video?.videoId) return;
    setCurrentVideo(video);
    addingToPlaylistRef.current = true;
    setAddingToPlaylist(true);
    setError(null);
    try {
      const videoUrl = `https://www.youtube.com/watch?v=${video.videoId}`;
      const existing = playlists.some(link => link.category === 'MUSIC_LIBRARY'
        && !parseYouTubePlayback(link.url)?.playlistId
        && parseYouTubePlayback(link.url)?.videoId === video.videoId);
      if (!existing) {
        const link = await api.createLink({ title: (video.title.trim() || `YouTube ${video.videoId}`).slice(0, 160),
          url: videoUrl, description: '', openMode: 'EMBEDDED', category: 'MUSIC_LIBRARY', isQuick: false });
        if (mounted.current) setPlaylists(items => [...items.filter(item => item.id !== link.id), link]);
        window.dispatchEvent(new Event(USER_LINKS_UPDATED_EVENT));
      }
      if (mounted.current) setAddedVideoId(video.videoId);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : t('The video could not be added to the playlist. Try again.'));
    } finally {
      addingToPlaylistRef.current = false;
      if (mounted.current) setAddingToPlaylist(false);
    }
  }

  async function askAi(kind: AiKind) {
    if (observerOnly || aiBusy || mode !== 'player') return;
    // Read the player at click time: autoplay may have moved on.
    const video = playerRef.current?.currentVideo() ?? currentVideo;
    if (!video?.videoId) return;
    setAiBusy(kind); setAiText(null); setError(null);
    try {
      const result = await api.youtubeVideoText(pane.id, video.videoId, kind);
      if (mounted.current) setAiText({ kind, title: video.title.trim() || `YouTube ${video.videoId}`, text: result.text, model: result.model });
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : t('Gemini could not read the video. Try again.'));
    } finally {
      if (mounted.current) setAiBusy(null);
    }
  }

  async function downloadVideo() {
    if (observerOnly || mode !== 'player' || (download && !download.asset)) return;
    // Read the player at click time: autoplay may have moved on.
    const video = playerRef.current?.currentVideo() ?? currentVideo;
    if (!video?.videoId) return;
    const title = video.title.trim() || `YouTube ${video.videoId}`;
    setDownload({ title, asset: null }); setError(null);
    try {
      let { job } = await api.youtubeDownload(pane.id, video.videoId, title);
      while (job.status === 'QUEUED' || job.status === 'RUNNING') {
        if (!mounted.current) return;
        ({ job } = await api.youtubeDownloadJob(pane.id, job.id));
      }
      const { asset, folder = null } = (job.result ?? {}) as { asset?: VideoAsset; folder?: string | null };
      if (job.status !== 'DONE' || !asset) throw new Error(job.error ?? t('The video could not be downloaded.'));
      if (mounted.current) setDownload({ title, asset, folder });
    } catch (cause) {
      if (mounted.current) { setDownload(null); setError(cause instanceof Error ? cause.message : t('The video could not be downloaded. Try again.')); }
    }
  }

  // Labels hide when the toolbar overflows with them and come back once it is as wide as it was with them.
  function fitToolbar() {
    const bar = toolbarRef.current;
    if (!bar) return;
    if (bar.dataset.compact !== 'true') {
      if (bar.scrollWidth > bar.clientWidth + 1) { labelledToolbarWidth.current = bar.scrollWidth; setToolbarCompact(true); }
    } else if (bar.clientWidth >= labelledToolbarWidth.current) setToolbarCompact(false);
  }
  useLayoutEffect(fitToolbar);
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => fitToolbar());
    observer.observe(bar);
    return () => observer.disconnect();
  }, [observerOnly, toolbarHidden]);

  // Loaded with the pane and again whenever the menu opens, so sign-in states stay current.
  // A selection made meanwhile wins over an older answer.
  const accountsRequest = useRef(0);
  function loadAccounts(initial: boolean) {
    if (observerOnly || typeof api.youtubeAccounts !== 'function') return () => undefined;
    const request = ++accountsRequest.current;
    void api.youtubeAccounts(pane.id).then(value => { if (accountsRequest.current === request) setAccounts(value); })
      .catch(() => { if (initial && accountsRequest.current === request) setAccounts(null); });
    return () => { if (accountsRequest.current === request) accountsRequest.current += 1; };
  }
  useEffect(() => loadAccounts(true), [pane.id, observerOnly]);

  useEffect(() => {
    if (observerOnly || typeof api.links !== 'function') return;
    let disposed = false;
    async function loadPlaylists() {
      try {
        const result = await api.links({ page: 1, pageSize: 100 });
        if (disposed) return;
        const list = Array.isArray(result?.data) ? result.data : [];
        const links = list.filter((link) =>
          (link.category === 'MUSIC_LIBRARY' || Boolean(parseYouTubePlayback(link.url)?.playlistId))
          && parseYouTubePlayback(link.url) !== null
        );
        setPlaylists(links);
      } catch {
        if (!disposed) setPlaylists([]);
      }
    }
    void loadPlaylists();
    window.addEventListener(USER_LINKS_UPDATED_EVENT, loadPlaylists);
    return () => {
      disposed = true;
      window.removeEventListener(USER_LINKS_UPDATED_EVENT, loadPlaylists);
    };
  }, [observerOnly]);

  async function selectAccount(profileId: string | null, reconnect = false) {
    if (pending || accountSwitching) return;
    const previousMode = mode;
    setAccountMenuOpen(false); setAccountSwitching(true); setPending(true); setError(null); setMode('loading');
    accountsRequest.current += 1;
    try {
      const result = reconnect && profileId ? await api.selectYouTubeAccount(pane.id, profileId, { signIn: true }) : await api.selectYouTubeAccount(pane.id, profileId);
      if (!mounted.current) return;
      setAccounts(current => current ? { ...current, selectedProfileId: result.selectedProfileId, effectiveProfileId: result.selectedProfileId } : current);
      setTargetUrl(reconnect ? googleSignInTarget(result.targetUrl, `https://accounts.google.com/ServiceLogin?service=youtube&continue=${encodeURIComponent("https://www.youtube.com/")}`) : result.targetUrl);
      setAccountRevision(value => value + 1);
      setMode('browse');
    } catch (cause) {
      if (mounted.current) { setError(cause instanceof Error ? cause.message : t('The Google account could not be selected.')); setMode(previousMode); }
    } finally { if (mounted.current) { setPending(false); setAccountSwitching(false); } }
  }
  const accountSummary = accounts ? selectedAccountSummary(accounts, t) : { name: t('Private pane profile'), status: null, tone: undefined };

  function save(value: YouTubePlayback) {
    if (observerOnly || !validYouTubePlayback(value)) return;
    if (latest.current?.videoId !== value.videoId) {
      setUrl(youtubePlaybackUrl(value));
    }
    latest.current = value;
    setCurrentVideo(current => current?.videoId === value.videoId && current.title === value.title
      ? current : { videoId: value.videoId, title: value.title });
    let cached = false;
    try {
      if (localKey.current) { localStorage.setItem(localKey.current, JSON.stringify(value)); cached = true; }
    } catch { /* Server persistence still works when local storage is unavailable. */ }
    ++saveGeneration.current;
    queuedSave.current = value;
    if (saving.current) return;
    saving.current = true;
    void (async () => {
      try {
        while (queuedSave.current) {
          const next = queuedSave.current;
          queuedSave.current = null;
          const generation = saveGeneration.current;
          try {
            await api.saveYouTubePlayback(pane.id, next);
            if (mounted.current && generation === saveGeneration.current) setSaveState('Progress saved');
          } catch {
            if (mounted.current && generation === saveGeneration.current) setSaveState(cached ? 'Saved on this device · sync pending' : 'Progress could not be saved');
          }
        }
      } finally { saving.current = false; }
    })();
  }

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    setMode('loading');
    setError(null);
    const load = async () => {
      if (observerOnly) { setMode('browse'); return; }
      try {
        const me = await api.me();
        if (disposed) return;
        if (!me.user?.id) throw new Error(t('Sign in to Space to restore YouTube.'));
        localKey.current = `space.youtube.playback.v1:${me.user.id}:${pane.id}`;
        const browseUrl = takeYouTubeBrowseIntent(pane.id);
        if (browseUrl) {
          setTargetUrl(browseUrl);
          setUrl(browseUrl);
          setMode('browse');
          return;
        }
        let cached: YouTubePlayback | null = null;
        try {
          const parsed: unknown = JSON.parse(localStorage.getItem(localKey.current) ?? 'null');
          if (validYouTubePlayback(parsed)) cached = parsed;
        } catch { /* Missing or invalid cache is ignored. */ }
        const { playback } = await api.youtubePlayback(pane.id);
        if (disposed) return;
        const stored = validYouTubePlayback(playback) ? playback : null;
        const restored = cached && (!stored || cached.updatedAt > stored.updatedAt) ? cached : stored;
        if (restored) {
          // A restored player owns no managed Chrome process, even after a tab crash.
          await api.stopBrowserSession(pane.id);
          if (disposed) return;
          latest.current = restored;
          setInitial(restored);
          setUrl(youtubePlaybackUrl(restored));
          setMode('player');
          save(restored);
        } else setMode('browse');
      } catch (cause) {
        if (disposed) return;
        hostAway.current = isBrowserHostAway(cause);
        setError(cause instanceof Error ? cause.message : t('YouTube could not restore.'));
      }
    };
    void load();
    return () => { disposed = true; mounted.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.id, observerOnly, reload]);

  useEffect(() => {
    if (mode !== 'loading' || !error || !hostAway.current) return;
    const timer = window.setTimeout(() => setReload((value) => value + 1), 5000);
    return () => window.clearTimeout(timer);
  }, [mode, error]);

  async function playLink(targetUrl?: string) {
    const nextUrl = (typeof targetUrl === 'string' ? targetUrl : url).trim();
    const parsed = parseYouTubePlayback(nextUrl);
    if (!parsed) { setError(t('Enter a YouTube video or playlist link.')); return; }
    setUrl(nextUrl);
    setPending(true); setError(null);
    try {
      await api.stopBrowserSession(pane.id);
      latest.current = parsed;
      setInitial(parsed);
      setAutoPlay(true);
      setIsPlaying(true);
      setPlayerRevision(r => r + 1);
      setMode('player');
      save(parsed);
    } catch { setError(t('The YouTube browser could not stop. Retry to release its resources before playing.')); }
    finally { setPending(false); }
  }

  const playLinkRef = useRef(playLink);
  playLinkRef.current = playLink;

  useEffect(() => {
    const handlePlayUrl = (e: Event) => {
      const customEvent = e as CustomEvent<{ paneId?: string; url?: string; title?: string }>;
      if (!customEvent.detail?.url) return;
      if (!customEvent.detail.paneId || customEvent.detail.paneId === pane.id) {
        void playLinkRef.current(customEvent.detail.url);
      }
    };
    window.addEventListener("space-play-youtube-url", handlePlayUrl);
    return () => {
      window.removeEventListener("space-play-youtube-url", handlePlayUrl);
    };
  }, [pane.id]);

  async function selectPlaylist(linkId: string) {
    if (pending || mode === 'loading') return;
    setSelectedPlaylistId(linkId);
    const chosen = playlists.find(item => item.id === linkId);
    if (!chosen) return;
    await playLink(chosen.url);
  }

  const currentPlaylistId = playlists.find(p => p.id === selectedPlaylistId && p.url === url)?.id
    ?? playlists.find(p => p.url === url || (Boolean(url) && Boolean(parseYouTubePlayback(p.url)?.playlistId) && parseYouTubePlayback(p.url)?.playlistId === parseYouTubePlayback(url)?.playlistId))?.id
    ?? '';

  async function watchCurrent(pageUrl: string) {
    setPending(true); setError(null);
    try {
      const stopped = await api.watchYouTube(pane.id);
      const parsed = parseYouTubePlayback(stopped.currentUrl ?? pageUrl);
      if (!parsed) throw new Error(t('The selected video could not be opened.'));
      latest.current = parsed; setInitial(parsed); setAutoPlay(true); setIsPlaying(true); setPlayerRevision(r => r + 1); setUrl(youtubePlaybackUrl(parsed)); setMode('player'); save(parsed);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('The selected video could not be opened.')); }
    finally { setPending(false); }
  }

  // A video opened in the YouTube browser moves straight to the player, where it keeps playing from the same second.
  const watchCurrentRef = useRef(watchCurrent);
  watchCurrentRef.current = watchCurrent;
  useEffect(() => {
    if (observerOnly || mode !== 'browse' || pending || pane.isMinimized || typeof api.browserPages !== 'function') return;
    let checking = false;
    let stopped = false;
    const timer = window.setInterval(() => {
      if (checking || document.hidden) return;
      checking = true;
      void api.browserPages(pane.id).then((pages) => {
        const page = pages.pages.find((item) => item.isActive);
        const videoId = page?.url ? parseYouTubePlayback(page.url)?.videoId : null;
        if (stopped || !page?.url) return;
        if (!videoId || videoId !== browseFromVideoId.current) browseFromVideoId.current = null;
        if (videoId && !browseFromVideoId.current) { stopped = true; void watchCurrentRef.current(page.url); }
      }).catch(() => undefined).finally(() => { checking = false; });
    }, 1500);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [pane.id, observerOnly, mode, pending, pane.isMinimized]);

  function browse() {
    browseFromVideoId.current = latest.current?.videoId ?? null;
    if (latest.current) setTargetUrl(youtubePlaybackUrl(latest.current));
    setIsPlaying(false);
    setMode('browse'); setError(null);
  }

  async function goHome() {
    if (pending || mode === 'loading') return;
    const previousMode = mode;
    setPending(true); setError(null); setAccountMenuOpen(false);
    setIsPlaying(false);
    if (mode !== 'browse') setMode('loading');
    try {
      if (previousMode !== 'browse') {
        await api.startBrowserSession(pane.id, { viewport: 'wide', targetUrl: 'https://www.youtube.com/', includeInitialFrame: false });
      }
      await api.navigateBrowser(pane.id, 'https://www.youtube.com/');
      setTargetUrl('https://www.youtube.com/');
      setUrl('');
      setMode('browse');
    } catch {
      setMode(previousMode);
      setError(t('YouTube Home could not open. Try again.'));
    } finally { setPending(false); }
  }

  const lastControlVolume = useRef(50);
  const directState = useRef({ mode, pending, isPlaying });
  directState.current = { mode, pending, isPlaying };
  useEffect(() => {
    if (observerOnly) return;
    return registerRoomPlaybackTarget(pane.id, { roomId: pane.roomId, kind: "YOUTUBE", playing: isPlaying,
      async control(command) {
        const player=playerRef.current;if(pending||mode!=="player"||!player)return false;
        if(["volume","mute","unmute"].includes(command.operation)){
          const prior=player.volumeLevel();if(prior===null)return false;
          if(command.operation==="mute"&&prior>0)lastControlVolume.current=prior;
          const next=command.operation==="mute"?0:command.operation==="unmute"?lastControlVolume.current:command.value??50;
          if(!player.volume(next))return false;
          const until=Date.now()+2000;
          while(Date.now()<until){if(Math.abs((player.volumeLevel()??-100)-next)<1)return true;await new Promise(r=>setTimeout(r,50));}return false;
        }
        if(command.operation==="seek"){
          const seconds=command.value??0;if(!player.seek(seconds))return false;
          const until=Date.now()+3000;
          while(Date.now()<until){if(Math.abs((player.position()??-100)-seconds)<3)return true;await new Promise(r=>setTimeout(r,100));}return false;
        }
        const before=player.currentVideo()?.videoId;
        const ok=await this.run({type:"MUSIC",action:command.operation.toUpperCase() as "PLAY"|"PAUSE"|"NEXT"|"PREVIOUS",target:"YOUTUBE"});
        if(!ok||!["next","previous"].includes(command.operation))return ok;
        const until=Date.now()+5000;
        while(Date.now()<until){const after=playerRef.current?.currentVideo()?.videoId;if(after&&after!==before)return true;await new Promise(r=>setTimeout(r,100));}return false;
      },
      async run(command) {
        if (pending || mode !== "player" || !playerRef.current) return false;
        if (command.action === "NEXT" || command.action === "PREVIOUS") {
          if (!playerRef.current.hasPlaylist() && playlists.length < 2) return false;
          if (command.action === "NEXT") handleNext(); else handlePrevious();
          return true;
        }
        if (command.action === "PLAY") playerRef.current.play(); else playerRef.current.pause();
        const until = Date.now() + 8000;
        while (Date.now() < until) {
          if (directState.current.isPlaying === (command.action === "PLAY")) return true;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        return false;
      }
    });
  }, [pane.id, pane.roomId, observerOnly, mode, pending, isPlaying, playlists, currentPlaylistId]);

  const isPlayerPlaying = mode === 'player' && isPlaying;
  const canNavigate = (mode === 'player' && (playerRef.current?.hasPlaylist() ?? Boolean(initial?.playlistId))) || playlists.length > 1;

  function handleTogglePlay() {
    if (pending || mode === 'loading') return;
    if (mode === 'player' && playerRef.current) {
      const trimmed = url.trim();
      const currentUrl = latest.current ? youtubePlaybackUrl(latest.current) : '';
      const isSameUrl = !trimmed || (latest.current && (
        trimmed === currentUrl ||
        (Boolean(latest.current.videoId) && trimmed.includes(latest.current.videoId)) ||
        (latest.current.playlistId !== null && trimmed.includes(latest.current.playlistId))
      ));
      if (isSameUrl) {
        playerRef.current.togglePlay();
        return;
      }
    }
    void playLink();
  }

  function handlePrevious() {
    if (pending || mode === 'loading') return;
    if (mode === 'player' && playerRef.current?.hasPlaylist()) {
      playerRef.current.previous();
      return;
    }
    if (playlists.length > 0) {
      const currentIndex = playlists.findIndex(p => p.id === currentPlaylistId);
      const prevIndex = currentIndex <= 0 ? playlists.length - 1 : currentIndex - 1;
      void selectPlaylist(playlists[prevIndex]!.id);
    }
  }

  function handleNext() {
    if (pending || mode === 'loading') return;
    if (mode === 'player' && playerRef.current?.hasPlaylist()) {
      playerRef.current.next();
      return;
    }
    if (playlists.length > 0) {
      const currentIndex = playlists.findIndex(p => p.id === currentPlaylistId);
      const nextIndex = (currentIndex + 1) % playlists.length;
      void selectPlaylist(playlists[nextIndex]!.id);
    }
  }

  return <section className="youtube-experience" aria-label={t("{title} YouTube", { title: pane.title })} data-youtube-mode={mode}>
    {!observerOnly && !toolbarHidden ? <div ref={toolbarRef} className="youtube-toolbar" data-compact={toolbarCompact ? 'true' : undefined}>
      {accounts ? <div className="youtube-account-picker">
        <button ref={accountButton} type="button" className="youtube-account-trigger youtube-tool-btn" aria-label={t("Google account for {title}", { title: pane.title })}
          title={t("Browser account: {account}", { account: [accountSummary.name, accountSummary.status].filter(Boolean).join(' · ') })} data-account-status={accountSummary.tone}
          aria-haspopup="menu" aria-expanded={accountMenuOpen} disabled={pending || mode === 'loading'}
          onClick={() => { if (!accountMenuOpen) loadAccounts(false); setAccountMenuOpen(!accountMenuOpen); }}><Users aria-hidden="true" /></button>
        {accountMenuOpen ? createPortal(<div ref={accountMenu} className="youtube-account-menu" role="menu" aria-label={t("YouTube Google accounts")} style={accountPosition}>
          <GoogleAccountMenuItems accounts={accounts} onSelect={profileId => void selectAccount(profileId)} onSignIn={profileId => void selectAccount(profileId, true)} />
        </div>, document.body) : null}
      </div> : null}
      <button type="button" className="youtube-tool-btn" title={t("YouTube Home")} aria-label={t("YouTube Home")} disabled={pending || mode === 'loading'} onClick={() => void goHome()}>
        <Home aria-hidden="true" />
        <span className="youtube-btn-label">{t("Home")}</span>
      </button>
      {playlists.length > 0 ? <div className="youtube-playlist-picker">
        <Music2 aria-hidden="true" className="youtube-playlist-icon" />
        <select
          className="youtube-playlist-select"
          aria-label={t("YouTube playlist")}
          title={t("Select a playlist")}
          value={currentPlaylistId}
          disabled={pending || mode === 'loading'}
          onChange={(event) => void selectPlaylist(event.target.value)}
        >
          <option value="">{t("Playlists…")}</option>
          {playlists.map((link) => (
            <option key={link.id} value={link.id}>{link.title}</option>
          ))}
        </select>
      </div> : null}
      <form className="youtube-link-form" onSubmit={(event) => { event.preventDefault(); void playLink(); }}>
        <input aria-label={t("YouTube video or playlist link")} placeholder={t("Paste a YouTube link")} value={url} onChange={(event) => setUrl(event.target.value)} />
      </form>
      {canNavigate ? <button
        type="button"
        className="youtube-tool-btn youtube-nav-btn"
        title={t("Previous track")}
        aria-label={t("Previous track")}
        disabled={pending || mode === 'loading'}
        onClick={handlePrevious}
      >
        <ChevronLeft aria-hidden="true" />
      </button> : null}
      {mode === 'player' || url.trim() ? <button
        type="button"
        className="youtube-tool-btn youtube-play-btn"
        title={isPlayerPlaying ? t("Pause") : t("Play")}
        aria-label={isPlayerPlaying ? t("Pause") : t("Play")}
        disabled={pending || mode === 'loading'}
        onClick={handleTogglePlay}
      >
        {isPlayerPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
        <span className="youtube-btn-label">{isPlayerPlaying ? t('Pause') : t('Play')}</span>
      </button> : null}
      {canNavigate ? <button
        type="button"
        className="youtube-tool-btn youtube-nav-btn"
        title={t("Next track")}
        aria-label={t("Next track")}
        disabled={pending || mode === 'loading'}
        onClick={handleNext}
      >
        <ChevronRight aria-hidden="true" />
      </button> : null}
      {mode === 'player' ? <>
      <button type="button" className="youtube-tool-btn" title={t("Add current video to Space playlist")}
        aria-label={addedVideoId === currentVideo?.videoId ? t('Added to Playlist') : t('Add to Playlist')}
        disabled={pending || !currentVideo?.videoId || addingToPlaylist || addedVideoId === currentVideo?.videoId}
        onClick={() => void addToPlaylist()}>
        {addedVideoId === currentVideo?.videoId ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}
        <span className="youtube-btn-label">{addingToPlaylist ? t('Adding…') : addedVideoId === currentVideo?.videoId ? t('Added to Playlist') : t('Add to Playlist')}</span>
      </button>
      <button type="button" className="youtube-tool-btn" title={t("Summarize this video with the AI model chosen in Settings → Assistants & AI → YouTube summary")}
        aria-label={aiBusy === 'summary' ? t('Summarizing video') : t('Summarize with AI')} disabled={pending || aiBusy !== null} onClick={() => void askAi('summary')}>
        <Sparkles aria-hidden="true" />
        <span className="youtube-btn-label">{aiBusy === 'summary' ? t('Summarizing…') : t('Summarize with AI')}</span>
      </button>
      <button type="button" className="youtube-tool-btn" title={t("Everything said in this video, as text, from the AI model chosen in Settings")}
        aria-label={aiBusy === 'transcript' ? t('Getting the full text') : t('Full text')} disabled={pending || aiBusy !== null} onClick={() => void askAi('transcript')}>
        <Captions aria-hidden="true" />
        <span className="youtube-btn-label">{aiBusy === 'transcript' ? t('Getting text…') : t('Full text')}</span>
      </button>
      <button type="button" className="youtube-tool-btn" title={t("Download this video into Agent Files and the Video library, at the folder and resolution of this pane's Settings, to cut clips from in a Video pane. Only for videos you have the rights to use.")}
        aria-label={download && !download.asset ? t('Downloading video') : t('Download video')} disabled={pending || Boolean(download && !download.asset)} onClick={() => void downloadVideo()}>
        <Download aria-hidden="true" />
        <span className="youtube-btn-label">{download && !download.asset ? t('Downloading…') : t('Download')}</span>
      </button>
      <button type="button" className="youtube-tool-btn" title={t("Browse YouTube")} aria-label={t("Browse YouTube")} disabled={pending} onClick={browse}>
        <Youtube aria-hidden="true" />
        <span className="youtube-btn-label">{t("Browse YouTube")}</span>
      </button>
      </> : null}
      <button type="button" className="youtube-tool-btn" title={t("YouTube settings: summary model, download folder and resolution")} aria-label={t("YouTube settings")}
        aria-expanded={settingsOpen} onClick={() => setSettingsOpen(open => !open)}>
        <Settings aria-hidden="true" />
      </button>
    </div> : null}
    {settingsOpen ? <section className="youtube-summary" aria-label={t("YouTube pane settings")}>
      <header><strong>{t("Settings")}</strong><small>{t("Your account, every YouTube pane")}</small>
        <button type="button" className="youtube-tool-btn" aria-label={t("Close settings")} title={t("Close")} onClick={() => setSettingsOpen(false)}><X aria-hidden="true" /></button>
      </header>
      <YouTubeSettingsCard />
    </section> : null}
    {error ? <div className="youtube-player-message" role="alert"><span>{error}</span>
      <button type="button" onClick={() => { setError(null); if (mode === 'loading') setReload((value) => value + 1); }}> {mode === 'loading' ? t('Retry') : t('Dismiss')} </button>
    </div> : null}
    {aiBusy ? <p className="youtube-summary" role="status">{aiBusy === 'transcript' ? t("Reading the video's captions; a video without them Gemini listens to, about a minute for every 10 minutes of video…") : t('Gemini is watching the video…')}</p> : null}
    {download && !download.asset ? <p className="youtube-summary" role="status">{t("Downloading “{title}”; long or 4K videos take several minutes, and Notifications tell you when it is done…", { title: download.title })}</p> : null}
    {download?.asset ? <section className="youtube-summary" aria-label={t("Downloaded video")}>
      <header><strong title={download.title}>{download.title}</strong>
        <small>{download.folder ? t('Agent Files › {folder} and the Video library', { folder: agentFilesFolderLabel(download.folder) }) : t('In the Video library')}{download.asset.width && download.asset.height ? ` · ${download.asset.width}×${download.asset.height}` : ''}</small>
        <a className="youtube-tool-btn" href={api.artifactFileUrl(download.asset.artifactId)} download={`${download.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'video'}.mp4`}
          title={t("Save the file to this device")} aria-label={t("Save file")}><Download aria-hidden="true" /></a>
        <button type="button" className="youtube-tool-btn" aria-label={t("Close")} title={t("Close")} onClick={() => setDownload(null)}><X aria-hidden="true" /></button>
      </header>
      <p>{t("Open a Video pane to cut clips from it: it is one of the Studio's sources.")}</p>
    </section> : null}
    {aiText ? <section className="youtube-summary" aria-label={aiText.kind === 'summary' ? t('AI summary') : t('Full text')}>
      <header><strong title={aiText.title}>{aiText.title}</strong><small>{aiText.kind === 'summary' ? t('Summary') : t('Full text')} · {aiText.model}</small>
        <ChatCopyButton text={aiText.text} label={t("Copy")} />
        <button type="button" className="youtube-tool-btn" aria-label={t("Close")} title={t("Close")} onClick={() => setAiText(null)}><X aria-hidden="true" /></button>
      </header>
      <p>{aiText.text}</p>
    </section> : null}
    <div className="youtube-content">
      {mode === 'loading' ? <p role="status">{accountSwitching ? t('Switching Google account…') : t('Restoring YouTube…')}</p> : null}
      {mode === 'browse' ? <ManagedYouTubeBrowser key={accountRevision} {...props} targetUrl={targetUrl} /> : null}
      {mode === 'player' && initial && !pane.isClosed ? (
        <YouTubeNativePlayer
          key={`player-${playerRevision}`}
          playbackKey={localKey.current ?? undefined}
          initial={initial}
          autoPlay={autoPlay}
          onProgress={save}
          onPlayingChange={setIsPlaying}
          playerRef={playerRef}
        />
      ) : null}
    </div>
  </section>;
}
