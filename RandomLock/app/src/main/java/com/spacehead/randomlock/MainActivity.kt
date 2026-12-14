package com.spacehead.randomlock

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.MediaStore
import android.provider.Settings
import android.util.Size
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.*
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val io = Executors.newFixedThreadPool(2)
    private val dp get() = resources.displayMetrics.density
    private fun Int.px() = (this * dp).toInt()

    private val BG = Color.parseColor("#0B0B0F")
    private val CARD = Color.parseColor("#17171D")
    private val TEXT = Color.parseColor("#F4F2FA")
    private val MUTED = Color.parseColor("#8A8796")
    private val ACCENT = Color.parseColor("#C9B6FF")

    private lateinit var grid: GridView
    private lateinit var count: TextView
    private lateinit var toggleBtn: TextView
    private lateinit var hint: TextView
    private lateinit var origBtn: TextView
    private var images = listOf<Uri>()
    private var skipBackup = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BG)
            setPadding(22.px(), 36.px(), 22.px(), 20.px())
        }
        root.addView(label("RANDOMLOCK", 11f, MUTED).apply { letterSpacing = 0.3f })
        root.addView(label("Your lockscreen,\nnever the same twice.", 28f, TEXT).apply {
            typeface = Typeface.create("sans-serif-light", Typeface.NORMAL)
            setPadding(0, 10.px(), 0, 6.px())
        })
        count = label("", 13f, MUTED)
        root.addView(count)

        toggleBtn = pill("", filled = true) { toggle() }
        root.addView(toggleBtn, lp(top = 22))

        val row = LinearLayout(this)
        row.addView(pill("+ From gallery", false) { pick() }, LinearLayout.LayoutParams(0, 48.px(), 1f).apply { rightMargin = 6.px() })
        row.addView(pill("Shuffle now", false) { shuffleNow() }, LinearLayout.LayoutParams(0, 48.px(), 1f).apply { leftMargin = 6.px() })
        root.addView(row, lp(top = 12))

        val row2 = LinearLayout(this)
        origBtn = pill("", false) { originalMenu() }
        row2.addView(origBtn, LinearLayout.LayoutParams(0, 48.px(), 1f).apply { rightMargin = 6.px() })
        row2.addView(pill("Restore original", false) { restoreOriginal() }, LinearLayout.LayoutParams(0, 48.px(), 1f).apply { leftMargin = 6.px() })
        root.addView(row2, lp(top = 12))

        hint = label("", 12f, ACCENT).apply {
            setPadding(0, 14.px(), 0, 0)
            setOnClickListener { fixHint() }
        }
        root.addView(hint)

        grid = GridView(this).apply {
            numColumns = 3
            horizontalSpacing = 8.px(); verticalSpacing = 8.px()
            stretchMode = GridView.STRETCH_COLUMN_WIDTH
            selector = GradientDrawable().apply { setColor(Color.TRANSPARENT) }
            isVerticalScrollBarEnabled = false
            setOnItemClickListener { _, _, pos, _ -> preview(images[pos]) }
            setOnItemLongClickListener { _, _, pos, _ -> remove(pos); true }
            emptyView
        }
        root.addView(grid, LinearLayout.LayoutParams(-1, 0, 1f).apply { topMargin = 18.px() })
        root.addView(label("Tip: add photos to the “${Album.NAME}” album in your Gallery — they join automatically. Tap to preview · long-press to remove.", 11f, MUTED).apply {
            setPadding(0, 12.px(), 0, 0); gravity = Gravity.CENTER
        })
        setContentView(root)
        askPermissions()
    }

    override fun onResume() { super.onResume(); refresh() }

    // ---------- actions ----------
    private fun askPermissions() {
        val perms = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= 33) {
            perms += Manifest.permission.READ_MEDIA_IMAGES
            perms += Manifest.permission.POST_NOTIFICATIONS
        } else perms += Manifest.permission.READ_EXTERNAL_STORAGE
        if (Build.VERSION.SDK_INT <= 28) perms += Manifest.permission.WRITE_EXTERNAL_STORAGE
        val missing = perms.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 2)
    }

    override fun onRequestPermissionsResult(rc: Int, p: Array<out String>, r: IntArray) = refresh()

    private fun toggle() {
        val on = !Prefs.enabled(this)
        if (on && images.isEmpty()) { toast("Add a few photos first"); return }
        if (on && !Original.exists(this)) {
            io.execute {
                val ok = Original.backupCurrent(this)
                runOnUiThread {
                    if (ok) { toast("Your current lockscreen is saved"); toggle() }
                    else AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                        .setTitle("Keep your current lockscreen?")
                        .setMessage("Android doesn't let this app read your current lockscreen. Pick the same photo from your gallery so it can be restored anytime.")
                        .setPositiveButton("Pick photo") { _, _ -> pickOriginal() }
                        .setNegativeButton("Skip") { _, _ -> skipBackup = true; toggle() }
                        .show()
                }
            }
            if (!skipBackup) return
        }
        Prefs.setEnabled(this, on)
        if (!on && Original.exists(this)) io.execute {
            if (Original.restore(this)) runOnUiThread { toast("Original lockscreen restored") }
        }
        if (on) {
            ShuffleService.start(this)
            if (Build.MANUFACTURER.equals("samsung", true)) samsungTips()
        } else ShuffleService.stop(this)
        refresh()
    }

    private fun pick() {
        val i = if (Build.VERSION.SDK_INT >= 33)
            Intent(MediaStore.ACTION_PICK_IMAGES).putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, MediaStore.getPickImagesMaxLimit())
        else Intent(Intent.ACTION_GET_CONTENT).setType("image/*")
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        startActivityForResult(i, 1)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(rc: Int, res: Int, data: Intent?) {
        if (rc == 4 && res == RESULT_OK && data?.data != null) {
            val u = data.data!!
            io.execute {
                val ok = Original.backupFrom(this, u)
                runOnUiThread { toast(if (ok) "Original saved" else "Couldn't save"); refresh() }
            }
            return
        }
        if (rc != 1 || res != RESULT_OK || data == null) return
        val uris = mutableListOf<Uri>()
        data.clipData?.let { for (i in 0 until it.itemCount) uris += it.getItemAt(i).uri }
        if (uris.isEmpty()) data.data?.let { uris += it }
        toast("Adding ${uris.size} to album…")
        io.execute {
            val n = uris.count { Album.import(this, it) != null }
            runOnUiThread { toast("$n added to ${Album.NAME}"); refresh() }
        }
    }

    private fun pickOriginal() = startActivityForResult(
        if (Build.VERSION.SDK_INT >= 33) Intent(MediaStore.ACTION_PICK_IMAGES)
        else Intent(Intent.ACTION_GET_CONTENT).setType("image/*"), 4)

    private fun originalMenu() {
        val opts = arrayOf("Save current lockscreen", "Choose from gallery", "View saved original")
        AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle("Original lockscreen")
            .setItems(opts) { _, w ->
                when (w) {
                    0 -> io.execute {
                        val ok = Original.backupCurrent(this)
                        runOnUiThread {
                            toast(if (ok) "Saved" else "Blocked by Android — choose from gallery instead")
                            if (!ok) pickOriginal() else refresh()
                        }
                    }
                    1 -> pickOriginal()
                    2 -> Original.bitmap(this)?.let { showPreview(it, null) } ?: toast("Nothing saved yet")
                }
            }.show()
    }

    private fun restoreOriginal() {
        if (!Original.exists(this)) { toast("No original saved yet"); return }
        if (Prefs.enabled(this)) { Prefs.setEnabled(this, false); ShuffleService.stop(this) }
        io.execute {
            val ok = Original.restore(this)
            runOnUiThread { toast(if (ok) "Original lockscreen restored · rotation off" else "Restore failed"); refresh() }
        }
    }

    // ---------- lockscreen preview ----------
    private fun preview(uri: Uri) = io.execute {
        val bmp = runCatching {
            contentResolver.openInputStream(uri)?.use {
                android.graphics.BitmapFactory.decodeStream(it, null,
                    android.graphics.BitmapFactory.Options().apply { inSampleSize = 2 })
            }
        }.getOrNull() ?: return@execute
        runOnUiThread { showPreview(bmp, uri) }
    }

    private fun showPreview(bmp: android.graphics.Bitmap, uri: Uri?) {
        val d = android.app.Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        val frame = FrameLayout(this)
        frame.addView(ImageView(this).apply {
            setImageBitmap(bmp); scaleType = ImageView.ScaleType.CENTER_CROP
        }, FrameLayout.LayoutParams(-1, -1))
        // Mock lockscreen overlay so you see how it will actually look
        val now = java.util.Calendar.getInstance()
        val overlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, 90.px(), 0, 0)
            addView(label(String.format("%02d:%02d", now.get(java.util.Calendar.HOUR_OF_DAY), now.get(java.util.Calendar.MINUTE)), 76f, Color.WHITE).apply {
                typeface = Typeface.create("sans-serif-thin", Typeface.NORMAL)
                setShadowLayer(12f, 0f, 2f, Color.parseColor("#66000000"))
            })
            addView(label(java.text.SimpleDateFormat("EEE, d MMMM", java.util.Locale.getDefault()).format(now.time), 16f, Color.WHITE).apply {
                setShadowLayer(8f, 0f, 1f, Color.parseColor("#66000000"))
            })
        }
        frame.addView(overlay, FrameLayout.LayoutParams(-1, -2))
        val bar = LinearLayout(this).apply { setPadding(22.px(), 0, 22.px(), 36.px()) }
        bar.addView(pill("Close", false) { d.dismiss() }.apply { setBackgroundColor(Color.TRANSPARENT)
            background = GradientDrawable().apply { cornerRadius = 100f * dp; setColor(Color.parseColor("#80000000")) } },
            LinearLayout.LayoutParams(0, 52.px(), 1f).apply { rightMargin = 6.px() })
        if (uri != null) bar.addView(pill("Set as lockscreen", true) {
            io.execute {
                if (!Original.exists(this)) Original.backupCurrent(this)
                val ok = WallpaperChanger.setOne(applicationContext, uri)
                runOnUiThread { toast(if (ok) "Lockscreen set" else "Couldn't set"); d.dismiss() }
            }
        }.apply { (background as GradientDrawable).setColor(ACCENT); setTextColor(BG) },
            LinearLayout.LayoutParams(0, 52.px(), 1f).apply { leftMargin = 6.px() })
        frame.addView(bar, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        d.setContentView(frame); d.show()
    }

    private fun shuffleNow() = io.execute {
        val ok = WallpaperChanger.shuffle(applicationContext)
        runOnUiThread { toast(if (ok) "Lockscreen changed" else "Add a few photos first") }
    }

    private fun remove(pos: Int) {
        val uri = images[pos]
        if (Build.VERSION.SDK_INT >= 30) {
            val req = MediaStore.createDeleteRequest(contentResolver, listOf(uri))
            startIntentSenderForResult(req.intentSender, 3, null, 0, 0, 0)
        } else AlertDialog.Builder(this).setMessage("Delete this photo from the album?")
            .setPositiveButton("Delete") { _, _ ->
                runCatching { contentResolver.delete(uri, null, null) }; refresh()
            }.setNegativeButton("Cancel", null).show()
    }

    private fun batteryExempt() =
        getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)

    @android.annotation.SuppressLint("BatteryLife")
    private fun fixHint() {
        if (!hasRead()) { askPermissions(); return }
        if (!batteryExempt()) runCatching {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }.onFailure {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        }
    }

    private fun samsungTips() = AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
        .setTitle("Samsung setup")
        .setMessage("1. Lock screen → Wallpaper services → None (turn off Dynamic Lock Screen).\n\n" +
            "2. Battery → Background usage limits → keep RandomLock out of Sleeping apps.\n\n" +
            "3. Tap “Allow background” in the app if shown.")
        .setPositiveButton("Got it", null).show()

    private fun hasRead() = checkSelfPermission(
        if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES
        else Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    // ---------- ui ----------
    private fun refresh() {
        io.execute {
            val list = Album.list(this)
            runOnUiThread {
                images = list
                val on = Prefs.enabled(this)
                count.text = "${images.size} photo${if (images.size == 1) "" else "s"} in “${Album.NAME}”"
                toggleBtn.text = if (on) "●  Rotation on" else "Turn on rotation"
                (toggleBtn.background as GradientDrawable).setColor(if (on) ACCENT else CARD)
                toggleBtn.setTextColor(if (on) BG else TEXT)
                origBtn.text = if (Original.exists(this)) "Original ✓" else "Save original"
                hint.text = when {
                    !hasRead() -> "Allow photo access to see your album  →"
                    on && !batteryExempt() -> "Allow background so rotation never stops  →"
                    else -> ""
                }
                hint.visibility = if (hint.text.isEmpty()) View.GONE else View.VISIBLE
                grid.adapter = Thumbs()
            }
        }
    }

    private fun label(t: String, size: Float, color: Int) = TextView(this).apply {
        text = t; textSize = size; setTextColor(color)
        typeface = Typeface.create("sans-serif", Typeface.NORMAL)
    }

    private fun pill(t: String, filled: Boolean, onClick: () -> Unit) = label(t, 14f, TEXT).apply {
        gravity = Gravity.CENTER
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        background = GradientDrawable().apply {
            cornerRadius = 100f * dp
            setColor(CARD)
            if (!filled) setStroke(1.px(), Color.parseColor("#2A2A33"))
        }
        minHeight = if (filled) 56.px() else 48.px()
        isClickable = true
        setOnClickListener {
            animate().scaleX(0.96f).scaleY(0.96f).setDuration(70).withEndAction {
                animate().scaleX(1f).scaleY(1f).setDuration(110).start()
            }.start()
            onClick()
        }
    }

    private fun lp(top: Int) = LinearLayout.LayoutParams(-1, -2).apply { topMargin = top.px() }
    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    private inner class Thumbs : BaseAdapter() {
        override fun getCount() = images.size
        override fun getItem(p: Int) = images[p]
        override fun getItemId(p: Int) = p.toLong()
        override fun getView(p: Int, convert: View?, parent: ViewGroup): View {
            val iv = (convert as? ImageView) ?: ImageView(this@MainActivity).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = AbsListView.LayoutParams(-1, 170.px())
                setBackgroundColor(CARD)
                outlineProvider = object : ViewOutlineProvider() {
                    override fun getOutline(v: View, o: Outline) = o.setRoundRect(0, 0, v.width, v.height, 16 * dp)
                }
                clipToOutline = true
            }
            val uri = images[p]
            iv.tag = uri; iv.setImageDrawable(null); iv.alpha = 0f
            io.execute {
                val bmp = runCatching {
                    if (Build.VERSION.SDK_INT >= 29) contentResolver.loadThumbnail(uri, Size(320, 480), null)
                    else contentResolver.openInputStream(uri)?.use {
                        android.graphics.BitmapFactory.decodeStream(it, null,
                            android.graphics.BitmapFactory.Options().apply { inSampleSize = 8 })
                    }
                }.getOrNull()
                runOnUiThread {
                    if (iv.tag == uri) { iv.setImageBitmap(bmp); iv.animate().alpha(1f).setDuration(180).start() }
                }
            }
            return iv
        }
    }
}
