package com.spacehead.randomlock

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Rect
import android.net.Uri
import android.os.PowerManager
import android.util.Log
import com.spacehead.randomlock.Store.lastIndex
import java.security.SecureRandom

/** Picks a truly random image (SecureRandom, no immediate repeat) and sets it as the lock wallpaper. */
object WallpaperChanger {
    private val rng = SecureRandom()

    fun shuffle(context: Context): Boolean {
        val images = Store.images(context)
        if (images.isEmpty()) return false
        var idx = rng.nextInt(images.size)
        if (images.size > 1 && idx == context.lastIndex) {
            idx = (idx + 1 + rng.nextInt(images.size - 1)) % images.size
        }
        // Keep the CPU awake while decoding/setting: after screen-off, Samsung (and others)
        // aggressively suspend the CPU, which can abort the change half-way.
        val wl = context.getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RandomLock:shuffle")
        wl.acquire(10_000)
        return try {
            val bmp = decode(context, Uri.parse(images[idx])) ?: return false
            val wm = WallpaperManager.getInstance(context)
            // Give One UI an explicit centre crop matching the screen aspect, otherwise
            // Samsung's lockscreen may zoom/offset the image unpredictably.
            val id = wm.setBitmap(bmp, screenCrop(context, bmp), true, WallpaperManager.FLAG_LOCK)
            if (id == 0) Log.w("RandomLock", "System rejected lock wallpaper")
            else context.lastIndex = idx
            id != 0
        } catch (e: Exception) {
            Log.e("RandomLock", "Failed to set wallpaper", e)
            false
        } finally {
            if (wl.isHeld) wl.release()
        }
    }

    private fun screenCrop(context: Context, bmp: Bitmap): Rect {
        val dm = context.resources.displayMetrics
        val sw = minOf(dm.widthPixels, dm.heightPixels).toFloat()
        val sh = maxOf(dm.widthPixels, dm.heightPixels).toFloat()
        val screen = sw / sh
        val img = bmp.width.toFloat() / bmp.height
        return if (img > screen) {
            val w = (bmp.height * screen).toInt(); val l = (bmp.width - w) / 2
            Rect(l, 0, l + w, bmp.height)
        } else {
            val h = (bmp.width / screen).toInt(); val t = (bmp.height - h) / 2
            Rect(0, t, bmp.width, t + h)
        }
    }

    /** Decodes the image downsampled to roughly screen size to save memory. */
    private fun decode(context: Context, uri: Uri): Bitmap? {
        val dm = context.resources.displayMetrics
        val target = maxOf(dm.widthPixels, dm.heightPixels)
        val cr = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= target) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
    }
}
