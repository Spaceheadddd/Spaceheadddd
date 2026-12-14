package com.spacehead.randomlock

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore

/**
 * The wallpaper pool is a real gallery album: Pictures/RandomLock.
 * Anything you move/copy into that album in Samsung Gallery / Google Photos joins the rotation.
 */
object Album {
    const val NAME = "RandomLock"
    private val RELATIVE = "${Environment.DIRECTORY_PICTURES}/$NAME/"
    private val COLLECTION: Uri = MediaStore.Images.Media.EXTERNAL_CONTENT_URI

    fun list(c: Context): List<Uri> {
        val out = mutableListOf<Uri>()
        val (sel, args) = if (Build.VERSION.SDK_INT >= 29)
            "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?" to arrayOf("$RELATIVE%")
        else
            "${MediaStore.Images.Media.BUCKET_DISPLAY_NAME} = ?" to arrayOf(NAME)
        c.contentResolver.query(
            COLLECTION, arrayOf(MediaStore.Images.Media._ID), sel, args,
            "${MediaStore.Images.Media.DATE_ADDED} DESC"
        )?.use { cur ->
            while (cur.moveToNext()) out += ContentUris.withAppendedId(COLLECTION, cur.getLong(0))
        }
        return out
    }

    /** Copies an image picked from the gallery into the album. */
    fun import(c: Context, src: Uri): Uri? {
        val cr = c.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, "rl_${System.currentTimeMillis()}.jpg")
            put(MediaStore.Images.Media.MIME_TYPE, cr.getType(src) ?: "image/jpeg")
            if (Build.VERSION.SDK_INT >= 29) {
                put(MediaStore.Images.Media.RELATIVE_PATH, RELATIVE)
                put(MediaStore.Images.Media.IS_PENDING, 1)
            } else {
                @Suppress("DEPRECATION")
                val dir = java.io.File(Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_PICTURES), NAME).apply { mkdirs() }
                put(MediaStore.Images.Media.DATA, java.io.File(dir, "rl_${System.nanoTime()}.jpg").path)
            }
        }
        val dst = cr.insert(COLLECTION, values) ?: return null
        return try {
            cr.openInputStream(src)!!.use { i -> cr.openOutputStream(dst)!!.use { i.copyTo(it) } }
            if (Build.VERSION.SDK_INT >= 29) cr.update(dst,
                ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
            dst
        } catch (e: Exception) {
            cr.delete(dst, null, null); null
        }
    }
}
