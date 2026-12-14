package com.spacehead.randomlock

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Log
import java.security.SecureRandom

/** Picks a truly random photo (SecureRandom, no immediate repeat). NEVER changes the system wallpaper. */
object WallpaperChanger {
    private val rng = SecureRandom()

    /** Next random photo for the layer mode (no wallpaper change). */
    fun next(context: Context): Uri? {
        val images = Album.list(context)
        if (images.isEmpty()) return null
        val u = images[pickIndex(context, images)]
        Prefs.setLast(context, u.lastPathSegment?.toLongOrNull() ?: -1)
        return u
    }

    fun decodeFor(context: Context, uri: Uri): Bitmap? = runCatching { decode(context, uri) }.getOrNull()

    private fun pickIndex(context: Context, images: List<Uri>): Int {
        val last = Prefs.last(context)
        var idx = rng.nextInt(images.size)
        if (images.size > 1 && images[idx].lastPathSegment?.toLongOrNull() == last) {
            idx = (idx + 1 + rng.nextInt(images.size - 1)) % images.size
        }
        return idx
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
        val opts = BitmapFactory.Options().apply {
            inSampleSize = sample
            inPreferredConfig = Bitmap.Config.RGB_565 // half the memory, less work
        }
        return cr.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
    }
}
