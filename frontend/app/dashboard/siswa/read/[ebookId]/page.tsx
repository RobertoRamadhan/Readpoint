'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  HelpCircle,
  LogOut,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { normalizeFileUrl } from '@/lib/file-url';

interface Ebook {
  id: number;
  title: string;
  author: string;
  pages: number;
  poin_per_halaman?: number;
  pdf_file?: string;
  pdf_file_url?: string;
  cover_image?: string;
  cover_image_url?: string;
}

export default function ReadEbookPage({ params }: { params: Promise<{ ebookId: string }> }) {
  const { user, loading, isAuthenticated, logout } = useAuth();
  const router = useRouter();
  const resolvedParams = use(params);
  const ebookId = Number(resolvedParams.ebookId);

  const [ebook, setEbook] = useState<Ebook | null>(null);
  const [loadingEbook, setLoadingEbook] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [fitMode, setFitMode] = useState<'width' | 'custom'>('width');
  const [isMobile, setIsMobile] = useState(false);
  const [readingActivityId, setReadingActivityId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readingProgress, setReadingProgress] = useState(0);
  const [initialPage, setInitialPage] = useState(1);
  const [pdfTotalPages, setPdfTotalPages] = useState(0);
  const [progressError, setProgressError] = useState('');
  const [readingTime, setReadingTime] = useState(0);
  const [showPointsModal, setShowPointsModal] = useState(false);
  const [earnedPoints, setEarnedPoints] = useState(0);

  const fetchedRef = useRef(false);
  const scrollDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedProgressRef = useRef('');
  const progressSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

  async function loadEbook() {
    try {
      setLoadingEbook(true);
      setError(null);
      const ebookRes = await api.ebooks.get(ebookId);

      if (ebookRes?.data) {
        const data = ebookRes.data as Ebook;
        setEbook({
          ...data,
          cover_image: normalizeFileUrl(data.cover_image_url || data.cover_image),
          cover_image_url: normalizeFileUrl(data.cover_image_url || data.cover_image),
          pdf_file: normalizeFileUrl(data.pdf_file_url || data.pdf_file),
          pdf_file_url: normalizeFileUrl(data.pdf_file_url || data.pdf_file),
        });
      } else {
        throw new Error('Gagal memuat data e-book');
      }

      const [progressResult, activityResult] = await Promise.allSettled([
        api.getReadingProgressForEbook(ebookId),
        api.ebooks.getProgress(ebookId),
      ]);
      const progress = progressResult.status === 'fulfilled'
        ? progressResult.value.data as { current_page?: number; total_pages?: number; progress_percentage?: number } | null
        : null;
      const latestActivity = activityResult.status === 'fulfilled'
        ? activityResult.value.data as { status?: string } | null
        : null;
      if (progressResult.status === 'rejected') {
        console.error('Failed to load reading progress:', progressResult.reason);
        setProgressError('Progres baca belum dapat dimuat. Buku dibuka dari halaman pertama.');
      }
      if (activityResult.status === 'rejected') {
        console.error('Failed to load latest reading activity:', activityResult.reason);
      }
      const completedActivity = latestActivity?.status === 'pending_validation' || latestActivity?.status === 'completed';
      if (progress?.current_page && !completedActivity) {
        setInitialPage(progress.current_page);
        setPdfTotalPages(progress.total_pages ?? 0);
        setReadingProgress(progress.progress_percentage ?? 0);
      }

      void startReadingActivity();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat e-book';
      setError(message);
    } finally {
      setLoadingEbook(false);
    }
  };

  async function startReadingActivity() {
    try {
      const response = await api.startReading(ebookId);
      const data = response.data as { id?: number } | undefined;
      setReadingActivityId(data?.id || null);
    } catch (activityError) {
      const message = activityError instanceof Error ? activityError.message : 'Sesi membaca tidak dapat disimpan.';
      if (message.includes('Batas 3 buku') || message.includes('menunggu validasi')) {
        setError(message);
      } else {
        console.error('Failed to start reading activity:', activityError);
        setProgressError('Sesi membaca tidak tersimpan. Periksa koneksi internet Anda.');
      }
    }
  }

  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated || !user || user.role !== 'siswa') {
      router.push('/login');
      return;
    }
    if (!ebookId || Number.isNaN(ebookId)) {
      router.push('/dashboard/siswa');
      return;
    }
    if (fetchedRef.current) return;
    fetchedRef.current = true;
    void loadEbook();
  }, [loading, isAuthenticated, user, ebookId]);

  const updateActivity = useCallback(() => {
    if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
    scrollDebounceRef.current = setTimeout(() => {
      if (readingActivityId && ebook) {
        const pagesRead = Math.max(1, Math.round((readingProgress / 100) * ebook.pages));
        api.updateActivityProgress(readingActivityId, {
          current_page: pagesRead,
          final_page: pagesRead,
          reading_time: readingTime,
        }).catch(() => {});
      }
    }, 1500);
  }, [readingActivityId, readingProgress, ebook, readingTime]);

  useEffect(() => {
    updateActivity();
    return () => {
      if (scrollDebounceRef.current) clearTimeout(scrollDebounceRef.current);
    };
  }, [updateActivity]);

  useEffect(() => {
    const timer = setInterval(() => setReadingTime((prev) => prev + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60).toString().padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  const pdfUrl = useMemo(() => normalizeFileUrl(ebook?.pdf_file_url || ebook?.pdf_file), [ebook]);
  const totalPages = pdfTotalPages || ebook?.pages || 10;
  const pagesRead = Math.max(1, Math.round((readingProgress / 100) * totalPages));
  const handlePageChange = useCallback((page: number, totalPages: number) => {
    setPdfTotalPages(totalPages);
    setReadingProgress(Math.round((page / totalPages) * 100));
    setProgressError('');
    const progressKey = `${page}:${totalPages}`;
    if (lastSavedProgressRef.current === progressKey) return;
    if (!lastSavedProgressRef.current && page === initialPage) {
      lastSavedProgressRef.current = progressKey;
      return;
    }
    lastSavedProgressRef.current = progressKey;
    progressSaveQueueRef.current = progressSaveQueueRef.current
      .then(() => api.saveReadingProgress({ ebook_id: ebookId, current_page: page, total_pages: totalPages }).then(() => undefined))
      .catch(() => {
        lastSavedProgressRef.current = '';
        setProgressError('Progres gagal disimpan. Periksa koneksi internet Anda.');
      });
  }, [ebookId, initialPage]);

  const completeReading = async () => {
    const totalPages = pdfTotalPages || ebook?.pages || 10;
    // Gunakan progress nyata, bukan paksa 100%
    const finalPagesRead = Math.max(1, Math.round((readingProgress / 100) * totalPages));
    const points = finalPagesRead * (ebook?.poin_per_halaman || 10);
    setEarnedPoints(points);

    if (readingActivityId) {
      try {
        await api.completeReading(readingActivityId, {
          final_page: finalPagesRead,
          notes: `Reading time: ${readingTime}s, Progress: ${readingProgress}%, Pages: ${finalPagesRead}/${totalPages}`,
        });
      } catch {
        // Tetap tampilkan modal selesai walau sinkronisasi gagal.
      }
    }

    setShowPointsModal(true);
    setTimeout(() => {
      setShowPointsModal(false);
      const goToQuiz = window.confirm(`Selesai membaca "${ebook?.title}"! 🎉\n\nPoin menunggu validasi guru.\n\nMau kerjakan kuis untuk poin tambahan?`);
      router.push(goToQuiz ? `/dashboard/siswa/quiz/${ebookId}` : '/dashboard/siswa');
    }, 1800);
  };

  if (loading || loadingEbook) return <LoadingScreen text={loading ? 'Memeriksa sesi...' : 'Memuat buku...'} />;

  if (error || !ebook) {
    const errorTitle = error?.includes('menunggu validasi')
      ? 'Buku sedang menunggu validasi'
      : error
        ? 'Buku belum dapat dibuka'
        : 'E-book Tidak Ditemukan';
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mb-4 text-5xl">📚</div>
          <h2 className="mb-2 text-xl font-black text-slate-900">{errorTitle}</h2>
          <p className="mb-6 text-sm text-slate-600">{error || 'E-book tidak tersedia.'}</p>
          <button onClick={() => router.push('/dashboard/siswa')} className="w-full rounded-xl bg-emerald-600 py-3 font-bold text-white hover:bg-emerald-700">← Kembali ke Dashboard</button>
        </div>
      </div>
    );
  }

  return (
    <div className="siswa-reader-page flex h-screen min-h-screen flex-col overflow-hidden bg-[#e8ebe4] text-[#202a23]">
      <style>{`
        .pdf-canvas-area::-webkit-scrollbar{width:10px;height:10px}
        .pdf-canvas-area::-webkit-scrollbar-track{background:#e8ebe4}
        .pdf-canvas-area::-webkit-scrollbar-thumb{background:#aeb9b1;border-radius:999px}
      `}</style>

      <header className="shrink-0 border-b border-[#dedfd3] bg-[#fbfaf6]">
        <div className="mx-auto flex h-[60px] max-w-[1440px] items-center justify-between gap-3 px-3 sm:px-5 lg:px-8">
          <button
            type="button"
            onClick={() => router.push('/dashboard/siswa')}
            className="flex h-10 shrink-0 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[#405148] transition hover:bg-[#edf2e9] hover:text-[#24543d]"
          >
            <ArrowLeft size={17} aria-hidden="true" />
            <span className="hidden sm:inline">Ruang Baca</span>
          </button>

          <div className="min-w-0 flex-1 text-center">
            <h1 className="truncate text-sm font-bold text-[#202a23] sm:text-base">{ebook.title}</h1>
            <p className="truncate text-[11px] text-[#687168] sm:text-xs">{ebook.author}</p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => router.push(`/dashboard/siswa/quiz/${ebookId}`)}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-[#24543d] transition hover:bg-[#edf2e9]"
              aria-label="Buka kuis"
              title="Kuis"
            >
              <HelpCircle size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="hidden h-10 w-10 items-center justify-center rounded-lg text-[#687168] transition hover:bg-red-50 hover:text-red-600 sm:flex"
              aria-label="Keluar"
              title="Keluar"
            >
              <LogOut size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={completeReading}
              className="flex h-10 items-center gap-2 rounded-lg bg-[#24543d] px-3 text-xs font-bold text-white transition hover:bg-[#173c2c] sm:px-4"
              aria-label="Selesai membaca"
            >
              <Check size={16} aria-hidden="true" />
              <span className="hidden md:inline">Selesai</span>
            </button>
          </div>
        </div>
      </header>

      <section className="shrink-0 border-b border-[#dedfd3] bg-[#fbfaf6] px-3 py-1.5 sm:px-5">
        <div className="mx-auto max-w-[1440px]">
          {progressError && (
            <p role="status" className="mb-1 text-center text-[11px] font-semibold text-[#9c8954]">
              {progressError}
            </p>
          )}
          <div className="flex items-center gap-3">
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] font-medium text-[#687168]" aria-label={`Waktu membaca ${formatTime(readingTime)}`}>
              <Clock3 size={12} aria-hidden="true" />
              {formatTime(readingTime)}
            </span>
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#e2e5dc]">
              <div
                className="h-full rounded-full bg-[#24543d] transition-all duration-500"
                style={{ width: `${Math.max(readingProgress, 2)}%` }}
              />
            </div>
            <span className="w-9 text-right text-[11px] font-semibold text-[#405148]">{readingProgress}%</span>
          </div>
        </div>
      </section>

      <main className="flex min-h-0 flex-1 flex-col">
        <div className="pdf-viewer-container relative flex h-full min-h-0 flex-col overflow-hidden bg-[#e8ebe4]">
          {showPointsModal && <PointsModal earnedPoints={earnedPoints} readingProgress={readingProgress} pagesRead={pagesRead} totalPages={pdfTotalPages || ebook.pages || 10} />}
          {pdfUrl ? (
            <PdfCanvasViewer
              src={pdfUrl}
              title={ebook.title}
              isMobile={isMobile}
              zoom={zoom}
              onZoomChange={setZoom}
              fitMode={fitMode}
              onFitModeChange={setFitMode}
              initialPage={initialPage}
              onPageChange={handlePageChange}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center text-white"><div className="text-6xl">📚</div><p className="font-semibold">PDF tidak tersedia</p><p className="text-sm text-slate-300">Hubungi guru untuk informasi lebih lanjut.</p></div>
          )}
        </div>
      </main>
    </div>
  );
}

function PdfCanvasViewer({ src, title, isMobile, zoom, onZoomChange, fitMode, onFitModeChange, initialPage, onPageChange }: { src: string; title: string; isMobile: boolean; zoom: number; onZoomChange: (zoom: number) => void; fitMode: 'width' | 'custom'; onFitModeChange: (mode: 'width' | 'custom') => void; initialPage: number; onPageChange: (page: number, totalPages: number) => void }) {
  const canvasAreaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const [totalPages, setTotalPages] = useState(0);
  const [canvasAreaWidth, setCanvasAreaWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const canvasArea = canvasAreaRef.current;
    if (!canvasArea) return;

    const updateSize = () => {
      setCanvasAreaWidth(Math.floor(canvasArea.getBoundingClientRect().width));
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(canvasArea);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadPdf = async () => {
      try {
        setLoading(true);
        setError('');
        const pdfjsLib = await loadPdfJs();
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const loadingTask = pdfjsLib.getDocument({ url: src, withCredentials: false });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        pdfRef.current = pdf;
        setTotalPages(pdf.numPages || 1);
        setPageNumber(Math.min(Math.max(initialPage, 1), pdf.numPages || 1));
      } catch {
        if (!cancelled) setError('PDF belum bisa ditampilkan di aplikasi. Gunakan tombol buka langsung.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadPdf();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) renderTaskRef.current.cancel?.();
      pdfRef.current?.destroy?.();
      pdfRef.current = null;
    };
  }, [src, initialPage]);

  useEffect(() => {
    let cancelled = false;

    const renderPage = async () => {
      const pdf = pdfRef.current;
      const canvas = canvasRef.current;
      if (!pdf || !canvas || !canvasAreaWidth) return;

      try {
        setRendering(true);
        if (renderTaskRef.current) {
          try { renderTaskRef.current.cancel?.(); } catch {}
        }

        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(1, canvasAreaWidth - (isMobile ? 24 : 48));
        const readingWidth = isMobile ? availableWidth : Math.min(availableWidth, 1250);
        const fitWidthScale = readingWidth / baseViewport.width;
        const requestedScale = fitMode === 'custom' ? fitWidthScale * (zoom / 100) : fitWidthScale;
        const minimumScale = isMobile ? 0.75 : 0.5;
        const scale = Math.min(isMobile ? 2.2 : 3.2, Math.max(minimumScale, requestedScale));
        const viewport = page.getViewport({ scale });
        const dpr = window.devicePixelRatio || 1;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas tidak tersedia');

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        context.setTransform(dpr, 0, 0, dpr, 0, 0);
        context.clearRect(0, 0, viewport.width, viewport.height);

        const renderTask = page.render({ canvasContext: context, viewport });
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        if (!cancelled) {
          onPageChange(pageNumber, Math.max(totalPages, 1));
        }
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) {
          setError('Halaman PDF gagal dirender. Coba buka langsung.');
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    renderPage();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) renderTaskRef.current.cancel?.();
    };
  }, [pageNumber, totalPages, isMobile, zoom, fitMode, canvasAreaWidth, onPageChange]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#e8ebe4] text-[#202a23]">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#d9ded5] bg-[#f8f8f3] px-3 py-1.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-1">
          <button onClick={() => setPageNumber((prev) => Math.max(1, prev - 1))} disabled={pageNumber <= 1 || loading || rendering} className="flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#405148] transition hover:bg-[#e8ece5] disabled:opacity-40 sm:px-3" aria-label="Halaman sebelumnya">
            <ChevronLeft size={16} aria-hidden="true" />
            <span className="hidden sm:inline">Sebelumnya</span>
          </button>
          <span className="min-w-[88px] text-center text-xs font-medium text-[#687168]">
            <span className="hidden sm:inline">Halaman </span>{pageNumber} / {totalPages || '—'}
          </span>
          <button onClick={() => setPageNumber((prev) => Math.min(totalPages || prev, prev + 1))} disabled={!totalPages || pageNumber >= totalPages || loading || rendering} className="flex h-9 items-center gap-1 rounded-lg bg-[#24543d] px-2 text-xs font-semibold text-white transition hover:bg-[#173c2c] disabled:opacity-40 sm:px-3" aria-label="Halaman berikutnya">
            <span className="hidden sm:inline">Lanjut</span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
        {!isMobile && (
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => { onFitModeChange('custom'); onZoomChange(Math.max(50, zoom - 10)); }} className="flex h-9 w-9 items-center justify-center rounded-lg text-[#526157] transition hover:bg-[#e8ece5] hover:text-[#173c2c]" aria-label="Perkecil">
              <Minus size={15} aria-hidden="true" />
            </button>
            <span className="min-w-12 text-center text-xs font-medium text-[#526157]">{fitMode === 'width' ? 'Lebar' : `${zoom}%`}</span>
            <button type="button" onClick={() => { onFitModeChange('custom'); onZoomChange(Math.min(300, zoom + 10)); }} className="flex h-9 w-9 items-center justify-center rounded-lg text-[#526157] transition hover:bg-[#e8ece5] hover:text-[#173c2c]" aria-label="Perbesar">
              <Plus size={15} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => { onFitModeChange('width'); onZoomChange(100); }} className="ml-1 flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-medium text-[#687168] transition hover:bg-[#e8ece5] hover:text-[#173c2c]" aria-label="Atur ulang ukuran">
              <RotateCcw size={13} aria-hidden="true" />
              Reset
            </button>
          </div>
        )}
      </div>

      <div
        ref={canvasAreaRef}
        className={`pdf-canvas-area flex min-h-0 flex-1 items-start justify-center overflow-auto ${isMobile ? 'p-3' : 'p-5'}`}
      >
        {loading ? (
          <div className="m-auto text-center"><div className="mx-auto mb-3 h-9 w-9 animate-spin rounded-full border-4 border-[#cbd4cb] border-t-[#24543d]" /><p className="text-sm font-medium text-[#526157]">Menyiapkan halaman...</p></div>
        ) : error ? (
          <div className="flex min-h-0 w-full flex-col gap-3">
            <p className="rounded-lg bg-[#f8f8f3] px-4 py-3 text-center text-sm font-medium text-[#526157]">{error} Menampilkan PDF dengan pembaca bawaan browser.</p>
            <iframe
              src={src}
              title={`PDF ${title}`}
              className="min-h-0 w-full flex-1 rounded-lg border-0 bg-white"
            />
            <a href={src} target="_blank" rel="noreferrer" className="block rounded-lg bg-[#24543d] px-4 py-3 text-center text-sm font-bold text-white hover:bg-[#173c2c]">Buka PDF di tab baru</a>
          </div>
        ) : (
          <div className="relative h-fit bg-white shadow-[0_12px_36px_rgba(27,39,31,0.16)]">
            {rendering && <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/70 text-sm font-medium text-[#526157]">Memuat halaman...</div>}
            <canvas ref={canvasRef} className="block max-w-full bg-white" />
          </div>
        )}
      </div>
    </div>
  );
}

function loadPdfJs(): Promise<any> {
  const existingLib = (window as any).pdfjsLib;
  if (existingLib) return Promise.resolve(existingLib);

  return new Promise((resolve, reject) => {
    const existingScript = document.querySelector('script[data-readpoint-pdfjs="true"]') as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve((window as any).pdfjsLib), { once: true });
      existingScript.addEventListener('error', () => reject(new Error('Gagal memuat PDF viewer')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    script.async = true;
    script.dataset.readpointPdfjs = 'true';
    script.onload = () => resolve((window as any).pdfjsLib);
    script.onerror = () => reject(new Error('Gagal memuat PDF viewer'));
    document.body.appendChild(script);
  });
}

function LoadingScreen({ text }: { text: string }) { return <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50"><div className="h-12 w-12 animate-spin rounded-full border-4 border-emerald-300 border-t-emerald-600" /><p className="text-sm font-semibold text-emerald-700">{text}</p></div>; }
function PointsModal({ earnedPoints, readingProgress, pagesRead, totalPages }: { earnedPoints: number; readingProgress: number; pagesRead: number; totalPages: number }) { return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"><div className="w-full max-w-sm rounded-3xl bg-white p-8 text-center shadow-2xl"><div className="mb-4 text-6xl">🎉</div><h2 className="text-3xl font-black text-emerald-600">Selamat!</h2><p className="mt-2 text-sm font-semibold text-slate-600">Kamu telah menyelesaikan membaca</p><div className="my-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-6"><p className="text-sm text-slate-600">Poin didapatkan</p><p className="text-5xl font-black text-emerald-600">{earnedPoints}</p><p className="mt-2 text-xs text-slate-500">Progress: {readingProgress}% | {pagesRead}/{totalPages} halaman</p></div><p className="text-sm text-slate-600">Tunggu sebentar...</p></div></div>; }
