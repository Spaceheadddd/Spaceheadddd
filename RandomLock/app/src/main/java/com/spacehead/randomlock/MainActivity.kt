package com.spacehead.randomlock

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*
import com.spacehead.randomlock.Store.enabled
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var grid: GridView
    private lateinit var toggle: Switch
    private lateinit var info: TextView
    private lateinit var battery: Button
    private var images = listOf<String>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (16 * resources.displayMetrics.density).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad * 2, pad, pad)
        }
        root.addView(TextView(this).apply { text = "RandomLock"; textSize = 26f })
        info = TextView(this).apply { setPadding(0, pad / 2, 0, pad / 2) }
        root.addView(info)
        toggle = Switch(this).apply {
            text = "Random lockscreen on every screen-off"
            setOnCheckedChangeListener { _, on -> setEnabled(on) }
        }
        root.addView(toggle)
        val buttons = LinearLayout(this).apply { setPadding(0, pad / 2, 0, pad / 2) }
        buttons.addView(Button(this).apply { text = "Add images"; setOnClickListener { pick() } },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        buttons.addView(Button(this).apply {
            text = "Shuffle now"
            setOnClickListener {
                io.execute {
                    val ok = WallpaperChanger.shuffle(applicationContext)
                    runOnUiThread { toast(if (ok) "Lockscreen changed" else "Add some images first") }
                }
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(buttons)
        battery = Button(this).apply {
            text = "Keep running in background (Samsung: required)"
            setOnClickListener { openBatterySettings() }
        }
        root.addView(battery)
        grid = GridView(this).apply {
            numColumns = 3
            horizontalSpacing = pad / 2
            verticalSpacing = pad / 2
            setOnItemLongClickListener { _, _, pos, _ -> confirmRemove(pos); true }
        }
        root.addView(grid, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)

        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
        toggle.isChecked = enabled
        refresh()
    }

    override fun onResume() {
        super.onResume()
        val pm = getSystemService(android.os.PowerManager::class.java)
        battery.visibility = if (pm.isIgnoringBatteryOptimizations(packageName)) View.GONE else View.VISIBLE
    }

    /** Samsung's "sleeping apps" / battery optimisation kills the screen-off listener otherwise. */
    @android.annotation.SuppressLint("BatteryLife")
    private fun openBatterySettings() {
        val req = Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
            Uri.parse("package:$packageName"))
        val fallback = Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.parse("package:$packageName"))
        runCatching { startActivity(req) }.onFailure { startActivity(fallback) }
    }

    private fun setEnabled(on: Boolean) {
        if (on && Store.images(this).isEmpty()) {
            toast("Add some images first"); toggle.isChecked = false; return
        }
        enabled = on
        if (on && Build.MANUFACTURER.equals("samsung", true)) {
            android.app.AlertDialog.Builder(this)
                .setTitle("Samsung setup")
                .setMessage("For a new lockscreen every time:\n\n" +
                    "1. Allow background use (button below).\n" +
                    "2. Settings → Lock screen → Wallpaper services → None " +
                    "(turn off Dynamic Lock Screen / Glance).\n" +
                    "3. Settings → Battery → Background usage limits → make sure RandomLock " +
                    "is not in Sleeping / Deep sleeping apps.")
                .setPositiveButton("OK", null).show()
        }
        if (on) ShuffleService.start(this) else ShuffleService.stop(this)
    }

    private fun pick() {
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }, 1)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 1 || resultCode != RESULT_OK || data == null) return
        val uris = mutableListOf<Uri>()
        data.clipData?.let { for (i in 0 until it.itemCount) uris += it.getItemAt(i).uri }
        data.data?.let { uris += it }
        uris.forEach {
            contentResolver.takePersistableUriPermission(it, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        Store.setImages(this, Store.images(this) + uris.map { it.toString() })
        refresh()
    }

    private fun confirmRemove(pos: Int) {
        android.app.AlertDialog.Builder(this)
            .setMessage("Remove this image from the rotation?")
            .setPositiveButton("Remove") { _, _ ->
                val uri = Uri.parse(images[pos])
                runCatching {
                    contentResolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                Store.setImages(this, images.filterIndexed { i, _ -> i != pos })
                refresh()
                if (images.isEmpty() && enabled) toggle.isChecked = false
            }
            .setNegativeButton("Cancel", null).show()
    }

    private fun refresh() {
        images = Store.images(this)
        info.text = "${images.size} image(s) selected. Long-press an image to remove it."
        grid.adapter = ThumbAdapter()
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    private inner class ThumbAdapter : BaseAdapter() {
        override fun getCount() = images.size
        override fun getItem(p: Int) = images[p]
        override fun getItemId(p: Int) = p.toLong()
        override fun getView(p: Int, convert: View?, parent: ViewGroup): View {
            val h = (180 * resources.displayMetrics.density).toInt()
            val iv = (convert as? ImageView) ?: ImageView(this@MainActivity).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = AbsListView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, h)
                foregroundGravity = Gravity.CENTER
            }
            iv.setImageDrawable(null)
            val uri = images[p]
            iv.tag = uri
            io.execute {
                val bmp = runCatching {
                    contentResolver.openInputStream(Uri.parse(uri))?.use {
                        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = 8 })
                    }
                }.getOrNull()
                runOnUiThread { if (iv.tag == uri) iv.setImageBitmap(bmp) }
            }
            return iv
        }
    }
}
