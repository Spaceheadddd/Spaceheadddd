package com.spacehead.randomlock

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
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
        return try {
            val bmp = decode(context, Uri.parse(images[idx])) ?: return false
            WallpaperManager.getInstance(context)
                .setBitmap(bmp, null, true, WallpaperManager.FLAG_LOCK)
            context.lastIndex = idx
            true
        } catch (e: Exception) {
            Log.e("RandomLock", "Failed to set wallpaper", e)
            false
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
