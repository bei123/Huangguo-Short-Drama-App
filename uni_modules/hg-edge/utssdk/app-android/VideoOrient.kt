package uts.sdk.modules.hgEdge

import android.content.Context
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * 用系统 MediaPlayer 异步取视频宽高（含部分 HLS）。
 * 在后台线程调用；内部切主线程创建播放器。
 */
object VideoOrient {
    /**
     * @return IntArray[w, h]；失败或超时返回 null
     */
    fun probeSize(context: Context, url: String, referer: String, timeoutMs: Int): IntArray? {
        if (url.isBlank()) {
            return null
        }
        val appCtx = context.applicationContext
        val latch = CountDownLatch(1)
        val result = AtomicReference<IntArray?>(null)
        val playerRef = AtomicReference<MediaPlayer?>(null)
        val main = Handler(Looper.getMainLooper())

        main.post {
            var mp: MediaPlayer? = null
            try {
                mp = MediaPlayer()
                playerRef.set(mp)
                val headers = HashMap<String, String>()
                if (referer.isNotBlank()) {
                    headers["Referer"] = referer
                }
                headers["User-Agent"] =
                    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36"
                // 带 header 必须走 Context + Uri 重载
                mp!!.setDataSource(appCtx, Uri.parse(url), headers)
                mp!!.setOnVideoSizeChangedListener { _, w, h ->
                    if (w > 0 && h > 0) {
                        result.compareAndSet(null, intArrayOf(w, h))
                        latch.countDown()
                    }
                }
                mp!!.setOnPreparedListener { prepared ->
                    try {
                        val w = prepared.videoWidth
                        val h = prepared.videoHeight
                        if (w > 0 && h > 0) {
                            result.compareAndSet(null, intArrayOf(w, h))
                        }
                    } catch (_: Throwable) {
                    } finally {
                        latch.countDown()
                    }
                }
                mp!!.setOnErrorListener { _, _, _ ->
                    latch.countDown()
                    true
                }
                mp!!.prepareAsync()
            } catch (_: Throwable) {
                try {
                    mp?.release()
                } catch (_: Throwable) {
                }
                playerRef.set(null)
                latch.countDown()
            }
        }

        val waitMs = if (timeoutMs > 500) timeoutMs else 8000
        try {
            latch.await(waitMs.toLong(), TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }

        main.post {
            try {
                val mp = playerRef.getAndSet(null)
                if (mp != null) {
                    try {
                        mp.setOnVideoSizeChangedListener(null)
                        mp.setOnPreparedListener(null)
                        mp.setOnErrorListener(null)
                    } catch (_: Throwable) {
                    }
                    try {
                        mp.release()
                    } catch (_: Throwable) {
                    }
                }
            } catch (_: Throwable) {
            }
        }

        return result.get()
    }
}
