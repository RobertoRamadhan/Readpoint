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
  const [fitWidth, setFitWidth] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [readingActivityId, setReadingActivityId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readingProgress, setReadingProgress] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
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
        setCurrentPage(progress.current_page);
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
      if (message.includes('Batas 3 buku')) {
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
    setCurrentPage(page);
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
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mb-4 text-5xl">📚</div>
          <h2 className="mb-2 text-xl font-black text-slate-900">E-book Tidak Ditemukan</h2>
          <p className="mb-6 text-sm text-slate-600">{error || 'E-book tidak tersedia.'}</p>
          <button onClick={() => router.push('/dashboard/siswa')} className="w-full rounded-xl bg-emerald-600 py-3 font-bold text-white hover:bg-emerald-700">← Kembali ke Dashboard</button>
        </div>
      </div>
    );
  }

  return (
    <div className="siswa-reader-page flex h-screen min-h-screen flex-col overflow-hidden bg-[#dfe4df] text-[#202a23]">
      <style>{`
        .pdf-viewer-container::-webkit-scrollbar{width:10px;height:10px}
        .pdf-viewer-container::-webkit-scrollbar-track{background:#dfe4df}
        .pdf-viewer-container::-webkit-scrollbar-thumb{background:#aeb9b1;border-radius:999px}
      `}</style>

      <header className="shrink-0 border-b border-[#dedfd3] bg-[#fbfaf6]/95 shadow-[0_4px_18px_rgba(32,42,35,.06)] backdrop-blur-xl">
        <div className="mx-auto flex h-[68px] max-w-[1440px] items-center justify-between gap-3 px-3 sm:px-5 lg:px-8">
          <button
            type="button"
            onClick={() => router.push('/dashboard/siswa')}
            className="flex h-11 shrink-0 items-center gap-2 rounded-xl border border-[#d9ddd2] bg-white px-3 text-sm font-bold text-[#405148] transition hover:border-[#24543d] hover:text-[#24543d]"
          >
            <ArrowLeft size={17} aria-hidden="true" />
            <span className="hidden sm:inline">Ruang Baca</span>
          </button>

          <div className="min-w-0 flex-1 text-center">
            <p className="mb-0.5 hidden text-[9px] font-black uppercase tracking-[0.18em] text-[#8a927f] sm:block">Sedang membaca</p>
            <h1 className="truncate text-sm font-black text-[#202a23] sm:text-base">{ebook.title}</h1>
            <p className="mt-0.5 truncate text-[11px] font-semibold text-[#687168] sm:text-xs">{ebook.author}</p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => router.push(`/dashboard/siswa/quiz/${ebookId}`)}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#d9ddd2] bg-white text-[#24543d] transition hover:bg-[#edf2e9]"
              aria-label="Buka kuis"
              title="Kuis"
            >
              <HelpCircle size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="hidden h-11 w-11 items-center justify-center rounded-xl border border-[#d9ddd2] bg-white text-[#687168] transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 sm:flex"
              aria-label="Keluar"
              title="Keluar"
            >
              <LogOut size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={completeReading}
              className="flex h-11 items-center gap-2 rounded-xl bg-[#24543d] px-3 text-xs font-black text-white shadow-sm transition hover:bg-[#173c2c] sm:px-4"
              aria-label="Selesai membaca"
            >
              <Check size={16} aria-hidden="true" />
              <span className="hidden md:inline">Selesai</span>
            </button>
          </div>
        </div>
      </header>

      <section className="shrink-0 border-b border-[#dedfd3] bg-[#fbfaf6] px-3 py-2 sm:px-5">
        <div className="mx-auto max-w-[1440px]">
          {progressError && (
            <p role="status" className="mb-1.5 text-center text-[11px] font-bold text-[#9c8954]">
              {progressError}
            </p>
          )}
          <div className="flex items-center gap-3">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e2e5dc]">
              <div
                className="h-full rounded-full bg-[#24543d] transition-all duration-500"
                style={{ width: `${Math.max(readingProgress, 2)}%` }}
              />
            </div>
            <span className="w-12 text-right text-xs font-black text-[#24543d]">{readingProgress}%</span>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold text-[#687168] sm:text-[11px]">
            <span className="inline-flex items-center gap-1.5">
              <Clock3 size={12} aria-hidden="true" />
              {formatTime(readingTime)}
            </span>
            <span>Halaman {currentPage}/{pdfTotalPages || ebook.pages || 10}</span>
          </div>
        </div>
      </section>

      {!isMobile && (
        <section className="shrink-0 border-b border-[#dedfd3] bg-[#f7f5ed] px-4 py-2">
          <div className="mx-auto flex max-w-[1440px] items-center justify-center gap-2">
            <button type="button" onClick={() => { setFitWidth(false); setZoom(Math.max(50, zoom - 10)); }} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#dedfd3] bg-white text-[#405148] transition hover:border-[#24543d] hover:text-[#24543d]" aria-label="Perkecil">
              <Minus size={15} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setFitWidth(!fitWidth)} className="h-9 min-w-16 rounded-lg border border-[#dedfd3] bg-white px-3 text-xs font-black text-[#405148] transition hover:border-[#24543d]">
              {fitWidth ? 'Fit' : `${zoom}%`}
            </button>
            <button type="button" onClick={() => { setFitWidth(false); setZoom(Math.min(300, zoom + 10)); }} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#dedfd3] bg-white text-[#405148] transition hover:border-[#24543d] hover:text-[#24543d]" aria-label="Perbesar">
              <Plus size={15} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => { setFitWidth(false); setZoom(100); }} className="flex h-9 items-center gap-1.5 rounded-lg border border-[#dedfd3] bg-white px-3 text-xs font-bold text-[#687168] transition hover:border-[#24543d] hover:text-[#24543d]" aria-label="Atur ulang ukuran">
              <RotateCcw size={13} aria-hidden="true" />
              Reset
            </button>
          </div>
        </section>
      )}

      <main className="min-h-0 flex-1">
        <div className="pdf-viewer-container relative h-full min-h-0 overflow-auto bg-[#dfe4df]">
          {showPointsModal && <PointsModal earnedPoints={earnedPoints} readingProgress={readingProgress} pagesRead={pagesRead} totalPages={pdfTotalPages || ebook.pages || 10} />}
          {pdfUrl ? (
            <PdfCanvasViewer
              src={pdfUrl}
              title={ebook.title}
              isMobile={isMobile}
              zoom={zoom}
              fitWidth={fitWidth}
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

function PdfCanvasViewer({ src, title, isMobile, zoom, fitWidth, initialPage, onPageChange }: { src: string; title: string; isMobile: boolean; zoom: number; fitWidth: boolean; initialPage: number; onPageChange: (page: number, totalPages: number) => void }) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const [pageNumber, setPageNumber] = useState(initialPage);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState('');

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
      const wrapper = wrapperRef.current;
      if (!pdf || !canvas || !wrapper) return;

      try {
        setRendering(true);
        if (renderTaskRef.current) {
          try { renderTaskRef.current.cancel?.(); } catch {}
        }

        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const baseViewport = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(280, wrapper.clientWidth - (isMobile ? 24 : 48));
        const readingWidth = isMobile ? availableWidth : Math.min(availableWidth, 900);
        const fitScale = readingWidth / baseViewport.width;
        const requestedScale = fitWidth ? fitScale : fitScale * (zoom / 100);
        const scale = Math.min(isMobile ? 2.2 : 3.2, Math.max(isMobile ? 0.75 : 0.85, requestedScale));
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
  }, [pageNumber, totalPages, isMobile, zoom, fitWidth, onPageChange]);

  return (
    <div ref={wrapperRef} className="flex min-h-full flex-col bg-slate-200 text-slate-900">
    <div className="sticky top-0 z-20 mx-auto flex w-full max-w-[1440px] items-center justify-between gap-2 border-b border-[#dedfd3] bg-[#fbfaf6]/95 px-3 py-2 shadow-sm backdrop-blur-xl">
      <button onClick={() => setPageNumber((prev) => Math.max(1, prev - 1))} disabled={pageNumber <= 1 || loading || rendering} className="flex h-9 items-center gap-1.5 rounded-lg border border-[#dedfd3] bg-white px-2.5 text-xs font-black text-[#405148] disabled:opacity-40 sm:px-3" aria-label="Halaman sebelumnya">
        <ChevronLeft size={15} aria-hidden="true" />
        <span className="hidden sm:inline">Sebelumnya</span>
      </button>
        <div className="min-w-0 text-center">
          <p className="truncate text-xs font-black">{title}</p>
        <p className="text-[11px] font-semibold text-slate-500">Halaman {pageNumber}/{totalPages || '-'}</p>
        </div>
        <button onClick={() => setPageNumber((prev) => Math.min(totalPages || prev, prev + 1))} disabled={!totalPages || pageNumber >= totalPages || loading || rendering} className="flex h-9 items-center gap-1.5 rounded-lg bg-[#24543d] px-2.5 text-xs font-black text-white disabled:opacity-40 sm:px-3" aria-label="Halaman berikutnya">
          <span className="hidden sm:inline">Lanjut</span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>

    <div className={`flex flex-1 items-start justify-center overflow-auto ${isMobile ? 'p-3' : 'px-6 py-5'}`}>
        {loading ? (
          <div className="mt-20 text-center"><div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-4 border-slate-300 border-t-emerald-600" /><p className="text-sm font-bold text-slate-700">Menyiapkan PDF...</p></div>
        ) : error ? (
          <div className="flex min-h-[65vh] w-full flex-col gap-3 p-2 sm:p-4">
            <p className="rounded-xl bg-white px-4 py-3 text-center text-sm font-bold text-slate-700">{error} Menampilkan PDF dengan pembaca bawaan browser.</p>
            <iframe
              src={src}
              title={`PDF ${title}`}
              className="min-h-[65vh] w-full flex-1 rounded-xl border-0 bg-white"
            />
            <a href={src} target="_blank" rel="noreferrer" className="block rounded-2xl bg-emerald-600 px-4 py-3 text-center text-sm font-black text-white">Buka PDF di tab baru</a>
          </div>
        ) : (
          <div className="relative rounded-xl bg-white p-1 shadow-xl">
            {rendering && <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-white/70 text-sm font-black text-slate-700">Memuat halaman...</div>}
            <canvas ref={canvasRef} className="block max-w-full rounded-lg bg-white" />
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
