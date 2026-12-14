package com.spacehead.randomlock

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.BitmapDrawable
import android.net.Uri
import java.io.File

/** Backs up the user's own lockscreen so RandomLock never permanently overwrites it. */
object Original {
    private fun file(c: Context) = File(c.filesDir, "original_lock.png")
    fun exists(c: Context) = file(c).exists()

    /** Tries to copy the current lock wallpaper. Returns false if the OS blocks access. */
    fun backupCurrent(c: Context): Boolean = runCatching {
        val wm = WallpaperManager.getInstance(c)
        val pfd = wm.getWallpaperFile(WallpaperManager.FLAG_LOCK)
            ?: wm.getWallpaperFile(WallpaperManager.FLAG_SYSTEM)
        if (pfd != null) pfd.use { p ->
            java.io.FileInputStream(p.fileDescriptor).use { i -> file(c).outputStream().use { i.copyTo(it) } }
        } else {
            val bmp = (wm.drawable as BitmapDrawable).bitmap
            file(c).outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        BitmapFactory.decodeFile(file(c).path) != null
    }.getOrElse { file(c).delete(); false }

    /** Uses a gallery photo as "my original" when the OS blocks reading the wallpaper. */
    fun backupFrom(c: Context, uri: Uri): Boolean = runCatching {
        c.contentResolver.openInputStream(uri)!!.use { i -> file(c).outputStream().use { i.copyTo(it) } }
        true
    }.getOrDefault(false)

    fun restore(c: Context): Boolean = runCatching {
        file(c).inputStream().use {
            WallpaperManager.getInstance(c).setStream(it, null, true, WallpaperManager.FLAG_LOCK) != 0
        }
    }.getOrDefault(false)

    fun bitmap(c: Context): Bitmap? = BitmapFactory.decodeFile(file(c).path,
        BitmapFactory.Options().apply { inSampleSize = 4 })
}
