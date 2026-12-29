<?php

namespace App\Http\Controllers\Api;

use App\Models\ReadingActivity;
use App\Models\Ebook;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use App\Http\Controllers\Controller;

class ReadingActivityController extends Controller
{
    // Mulai membaca buku
    public function startReading(Request $request)
    {
        $validated = $request->validate([
            'ebook_id' => 'required|exists:ebooks,id',
        ]);

        $activity = DB::transaction(function () use ($request, $validated) {
            $user = User::whereKey($request->user()->id)->lockForUpdate()->firstOrFail();
            $ebook = Ebook::where('is_active', true)->findOrFail($validated['ebook_id']);

            if (ReadingActivity::hasPendingValidationFor($user->id, $ebook->id)) {
                abort(response()->json([
                    'message' => ReadingActivity::PENDING_VALIDATION_MESSAGE,
                    'status' => 'pending_validation',
                ], 409));
            }

            $existingActivity = ReadingActivity::where('user_id', $user->id)
                ->where('ebook_id', $ebook->id)
                ->where('status', 'ongoing')
                ->latest('id')
                ->first();

            if ($existingActivity) {
                return $existingActivity;
            }

            $activeBookCount = ReadingActivity::where('user_id', $user->id)
                ->where('status', 'ongoing')
                ->distinct('ebook_id')
                ->count('ebook_id');

            if ($activeBookCount >= ReadingActivity::MAX_ACTIVE_BOOKS) {
                abort(response()->json([
                    'message' => 'Batas ' . ReadingActivity::MAX_ACTIVE_BOOKS . ' buku yang sedang dibaca sudah tercapai. Selesaikan salah satu buku terlebih dahulu.',
                    'max_active_books' => ReadingActivity::MAX_ACTIVE_BOOKS,
                    'active_books' => $activeBookCount,
                ], 409));
            }

            return ReadingActivity::create([
                'user_id' => $user->id,
                'ebook_id' => $ebook->id,
                'started_at' => now(),
                'current_page' => 1,
                'duration_minutes' => 0,
                'status' => 'ongoing',
            ]);
        });

        return response()->json([
            'message' => 'Reading session started',
            'data' => $activity,
        ], $activity->wasRecentlyCreated ? 201 : 200);
    }

    // Update progress membaca
    public function updateProgress(Request $request, $activityId)
    {
        $validated = $request->validate([
            'current_page'     => 'required|integer|min:1',
            'duration_minutes' => 'sometimes|integer|min:0',
            'reading_time'     => 'sometimes|integer|min:0', // dalam detik (dari frontend)
            'final_page'       => 'sometimes|integer|min:1',
        ]);

        $activity = ReadingActivity::where('id', $activityId)
            ->where('user_id', $request->user()->id)
            ->firstOrFail();

        // Hitung durasi: terima reading_time (detik) atau duration_minutes (menit)
        $durationMinutes = null;
        if (isset($validated['duration_minutes'])) {
            $durationMinutes = $validated['duration_minutes'];
        } elseif (isset($validated['reading_time'])) {
            $durationMinutes = (int) ceil($validated['reading_time'] / 60);
        }

        $updateData = [
            'current_page' => $validated['current_page'],
        ];
        if ($durationMinutes !== null) {
            $updateData['duration_minutes'] = $durationMinutes;
        }
        if (isset($validated['final_page'])) {
            $updateData['final_page'] = $validated['final_page'];
        }

        $activity->update($updateData);

        return response()->json([
            'message' => 'Progress updated',
            'data' => $activity,
        ]);
    }

    // Selesai membaca (submit untuk validasi)
    public function completeReading(Request $request, $activityId)
    {
        $validated = $request->validate([
            'final_page' => 'required|integer|min:1',
            'notes' => 'nullable|string|max:500',
        ]);

        $activity = DB::transaction(function () use ($request, $activityId, $validated) {
            $user = User::whereKey($request->user()->id)->lockForUpdate()->firstOrFail();
            $activity = ReadingActivity::where('id', $activityId)
                ->where('user_id', $user->id)
                ->lockForUpdate()
                ->firstOrFail();
            if ($activity->status !== 'ongoing') {
                abort(response()->json(['message' => 'Sesi membaca ini sudah dikirim untuk validasi atau telah ditinjau.'], 409));
            }

            $activity->update([
                'final_page' => $validated['final_page'],
                'notes' => $validated['notes'] ?? null,
                'completed_at' => now(),
                'status' => 'pending_validation',
            ]);

            return $activity->refresh();
        });

        return response()->json([
            'message' => 'Reading activity submitted for validation',
            'data' => $activity,
            'required_quiz' => true, // Siswa perlu mengerjakan quiz untuk validasi
        ]);
    }

    // Get aktivitas membaca siswa
    public function getMyActivities(Request $request)
    {
        $activities = ReadingActivity::where('user_id', $request->user()->id)
            ->with('ebook')
            ->orderBy('created_at', 'desc')
            ->get();

        return response()->json([
            'data' => $activities,
        ]);
    }

    // Get aktivitas membaca by ID
    public function getActivity(Request $request, $activityId)
    {
        $activity = ReadingActivity::where('id', $activityId)
            ->where('user_id', $request->user()->id)
            ->with('ebook')
            ->firstOrFail();

        return response()->json([
            'data' => $activity,
        ]);
    }

    // Get buku yang sering dibaca siswa
    public function getFrequentlyReadBooks(Request $request)
    {
        $frequentlyReadBooks = ReadingActivity::select('ebook_id', \DB::raw('COUNT(*) as read_count'))
            ->groupBy('ebook_id')
            ->orderBy('read_count', 'desc')
            ->limit(5)
            ->with('ebook')
            ->get()
            ->map(function ($activity) {
                $ebook = $activity->ebook;
                if ($ebook) {
                    $ebook->cover_image_url = \App\Services\StorageHelper::url($ebook->cover_image, 'cover');
                    $ebook->pdf_file_url    = \App\Services\StorageHelper::url($ebook->file_path, 'ebook');
                    $ebook->read_count = $activity->read_count;
                }
                return $ebook;
            })
            ->filter(fn($e) => $e !== null);

        return response()->json(['data' => $frequentlyReadBooks]);
    }
}
