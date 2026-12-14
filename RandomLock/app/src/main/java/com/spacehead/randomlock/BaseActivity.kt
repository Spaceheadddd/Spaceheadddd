package com.spacehead.randomlock

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.widget.Toast
import java.util.concurrent.Executors

/** Shared: edge-to-edge dark window, gallery picker that imports into the album. */
abstract class BaseActivity : Activity() {
    protected val io = Executors.newFixedThreadPool(2)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Ui.BG
        window.navigationBarColor = Ui.BG
    }

    open fun onPhotosChanged() {}

    fun pickPhotos() = startActivityForResult(
        if (Build.VERSION.SDK_INT >= 33)
            Intent(MediaStore.ACTION_PICK_IMAGES).putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())
        else Intent(Intent.ACTION_GET_CONTENT).setType("image/*")
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), 1)

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(rc: Int, res: Int, data: Intent?) {
        if (res != RESULT_OK || data == null) { if (rc == 3) onPhotosChanged(); return }
        if (rc == 3) onPhotosChanged()
        if (rc != 1) return
        val uris = mutableListOf<Uri>()
        data.clipData?.let { for (i in 0 until it.itemCount) uris += it.getItemAt(i).uri }
        if (uris.isEmpty()) data.data?.let { uris += it }
        toast("Adding ${uris.size}…")
        io.execute {
            val n = uris.count { Album.import(this, it) != null }
            runOnUiThread { toast("$n added to your ${Album.NAME} album"); onPhotosChanged() }
        }
    }

    fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()
}
