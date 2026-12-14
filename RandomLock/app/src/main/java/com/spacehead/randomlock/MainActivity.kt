package com.spacehead.randomlock

import android.app.AlertDialog
import android.app.Dialog
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.util.Size
import android.view.Gravity
import android.view.View
import android.widget.*
import com.spacehead.randomlock.Ui.body
import com.spacehead.randomlock.Ui.button
import com.spacehead.randomlock.Ui.eyebrow
import com.spacehead.randomlock.Ui.phonePreview
import com.spacehead.randomlock.Ui.px
import com.spacehead.randomlock.Ui.rounded
import com.spacehead.randomlock.Ui.text

class MainActivity : BaseActivity() {
    private lateinit var content: LinearLayout
    private var images = listOf<Uri>()
    private var heroUri: Uri? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (!Prefs.onboarded(this)) {
            startActivity(Intent(this, OnboardingActivity::class.java)); finish(); return
        }
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(px(22), px(22), px(22), px(40))
        }
        setContentView(ScrollView(this).apply {
            setBackgroundColor(Ui.BG); isVerticalScrollBarEnabled = false; addView(content)
        })
    }

    override fun onResume() { super.onResume(); if (::content.isInitialized) load() }
    override fun onPhotosChanged() = load()
    override fun onRequestPermissionsResult(rc: Int, p: Array<out String>, r: IntArray) = load()

    private fun load() = io.execute {
        val list = Album.list(this)
        if (heroUri == null || heroUri !in list) heroUri = list.randomOrNull()
        val hero = heroUri?.let { thumb(it, 540, 1140) }
        runOnUiThread { images = list; render(hero) }
    }

    private fun render(hero: Bitmap?) {
        content.removeAllViews()
        val on = Prefs.enabled(this)

        // Header
        val header = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        header.addView(eyebrow("RandomLock"), LinearLayout.LayoutParams(0, -2, 1f))
        header.addView(text("Guide", 14f, Ui.MUTED, "sans-serif-medium").apply {
            setPadding(px(14), px(10), 0, px(10))
            setOnClickListener { startActivity(Intent(this@MainActivity, OnboardingActivity::class.java)) }
        })
        content.addView(header)

        // Hero preview
        val heroBox = FrameLayout(this)
        val phone = phonePreview(hero, 200).apply {
            setOnClickListener { if (images.size > 1) { heroUri = images.filter { it != heroUri }.random(); load() } }
            setOnLongClickListener { heroUri?.let { openPreview(it) }; true }
        }
        heroBox.addView(phone, FrameLayout.LayoutParams(px(200), (px(200) * 2.1f).toInt(), Gravity.CENTER))
        if (hero == null) heroBox.addView(text("Add photos to see a preview", 13f, Ui.MUTED).apply { gravity = Gravity.CENTER },
            FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
        content.addView(heroBox, LinearLayout.LayoutParams(-1, -2).apply { topMargin = px(18) })
        content.addView(text(if (images.size > 1) "Tap for another · hold for full screen" else " ", 12f, Ui.MUTED).apply {
            gravity = Gravity.CENTER; setPadding(0, px(12), 0, 0)
        })

        // Power card
        val power = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL; setPadding(px(22), px(20), px(18), px(20))
            background = Ui.round(if (on) Ui.SURFACE2 else Ui.SURFACE, px(26).toFloat(), px(1), if (on) Ui.ACCENT else Ui.LINE)
        }
        val labels = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        labels.addView(text(if (on) "On" else "Off", 22f, if (on) Ui.ACCENT else Ui.TEXT, "sans-serif-medium"))
        labels.addView(text("Your lockscreen is never changed", 13f, Ui.MUTED).apply { setPadding(0, px(4), 0, 0) })
        power.addView(labels, LinearLayout.LayoutParams(0, -2, 1f))
        power.addView(Switch(this).apply {
            isChecked = on; setOnCheckedChangeListener { _, v -> setOn(v) }
            thumbTintList = android.content.res.ColorStateList.valueOf(if (on) Ui.BG else Ui.MUTED)
            trackTintList = android.content.res.ColorStateList.valueOf(if (on) Ui.ACCENT else Ui.LINE)
            scaleX = 1.2f; scaleY = 1.2f
        })
        content.addView(power, lp(28))

        // Health: anything needing attention, each one tap to fix
        val issues = mutableListOf<Pair<String, () -> Unit>>()
        if (!Setup.hasPhotos(this)) issues += "Allow photo access" to { Setup.askPhotos(this) }
        if (!Setup.hasOverlay(this)) issues += "Allow display over lockscreen" to { Setup.openOverlay(this) }
        if (!Setup.hasBattery(this)) issues += "Allow background running" to { Setup.openBattery(this) }
        issues.forEach { (t, fix) ->
            content.addView(text("$t   →", 14f, Ui.ACCENT, "sans-serif-medium").apply {
                setPadding(px(20), px(16), px(20), px(16))
                background = Ui.round(Color.parseColor("#1A1726"), px(18).toFloat())
                setOnClickListener { fix() }
            }, lp(10))
        }

        // How long the photo shows before your real lockscreen appears
        content.addView(eyebrow("Show photo for"), lp(30))
        val seg = LinearLayout(this).apply { background = Ui.round(Ui.SURFACE, px(100).toFloat()); setPadding(px(4), px(4), px(4), px(4)) }
        listOf(2, 4, 6, 10).forEach { n ->
            val sel = Prefs.showSeconds(this) == n
            seg.addView(text("${n}s", 14f, if (sel) Ui.BG else Ui.MUTED, "sans-serif-medium").apply {
                gravity = Gravity.CENTER; minHeight = px(42)
                background = if (sel) Ui.round(Ui.ACCENT, px(100).toFloat()) else null
                setOnClickListener { Prefs.setShowSeconds(this@MainActivity, n); load() }
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }
        content.addView(seg, lp(12))
        content.addView(body("Then it fades out and your normal lockscreen is there: clock, widgets, camera and phone shortcuts, fingerprint. Tap to skip, and unlocking dismisses it instantly.").apply { textSize = 13f; setPadding(px(4), px(10), px(4), 0) })

        // Actions
        val row = LinearLayout(this)
        row.addView(button("Add photos", true) { pickPhotos() }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = px(6) })
        row.addView(button("Try it now", false) { tryNow() }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = px(6) })
        content.addView(row, lp(24))

        // Album grid
        val ah = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        ah.addView(eyebrow("Album · ${images.size}"), LinearLayout.LayoutParams(0, -2, 1f))
        ah.addView(text("Open in Gallery", 13f, Ui.MUTED).apply { setOnClickListener { Setup.openAlbumInGallery(this@MainActivity) } })
        content.addView(ah, lp(34))
        if (images.isEmpty()) content.addView(body("No photos yet. Tap Add photos, or move photos into the “${Album.NAME}” album in Gallery.").apply { textSize = 13f }, lp(12))
        images.chunked(3).forEach { chunk ->
            val r = LinearLayout(this)
            for (k in 0 until 3) {
                val cell = ImageView(this).apply {
                    scaleType = ImageView.ScaleType.CENTER_CROP; setBackgroundColor(Ui.SURFACE); rounded(px(16).toFloat())
                }
                r.addView(cell, LinearLayout.LayoutParams(0, px(176), 1f).apply {
                    if (k > 0) marginStart = px(4); if (k < 2) marginEnd = px(4)
                })
                val u = chunk.getOrNull(k)
                if (u == null) { cell.visibility = View.INVISIBLE; continue }
                cell.setOnClickListener { openPreview(u) }
                io.execute { val b = thumb(u, 300, 450); runOnUiThread { cell.alpha = 0f; cell.setImageBitmap(b); cell.animate().alpha(1f).setDuration(200).start() } }
            }
            content.addView(r, lp(8))
        }
        content.addView(text("Version ${packageManager.getPackageInfo(packageName, 0).versionName}", 11f, Ui.LINE).apply { gravity = Gravity.CENTER }, lp(30))
    }

    // ---------- behaviour ----------
    private fun setOn(on: Boolean) {
        if (on == Prefs.enabled(this)) return
        if (on && images.isEmpty()) { toast("Add a few photos first"); load(); return }
        Prefs.setEnabled(this, on)
        if (on) { ShuffleService.start(this); if (!Setup.hasOverlay(this)) Setup.openOverlay(this) }
        else ShuffleService.stop(this)
        load()
    }

    private fun tryNow() {
        if (images.isEmpty()) { toast("Add a few photos first"); return }
        if (!Setup.hasOverlay(this)) { Setup.openOverlay(this); return }
        startActivity(Intent(this, LockLayerActivity::class.java))
    }

    private fun openPreview(uri: Uri) = io.execute {
        val bmp = thumb(uri, 1080, 2280) ?: return@execute
        runOnUiThread {
            val d = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
            val f = FrameLayout(this)
            val phone = phonePreview(bmp, 1).apply { layoutParams = FrameLayout.LayoutParams(-1, -1); background = null; clipToOutline = false }
            // full-size clock for the full-screen preview
            (phone.getChildAt(2) as LinearLayout).apply {
                setPadding(0, px(110), 0, 0)
                (getChildAt(0) as TextView).textSize = 84f; (getChildAt(1) as TextView).textSize = 16f
            }
            f.addView(phone)
            val bar = LinearLayout(this).apply { setPadding(px(22), 0, px(22), px(34)) }
            bar.addView(button("Remove", false) { d.dismiss(); delete(uri) }.apply {
                background = Ui.round(0x99000000.toInt(), px(100).toFloat())
            }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = px(6) })
            bar.addView(button("Close", true) { d.dismiss() }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = px(6) })
            f.addView(bar, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
            f.setOnClickListener { d.dismiss() }
            d.setContentView(f); d.show()
        }
    }

    private fun delete(uri: Uri) {
        if (Build.VERSION.SDK_INT >= 30)
            startIntentSenderForResult(MediaStore.createDeleteRequest(contentResolver, listOf(uri)).intentSender, 3, null, 0, 0, 0)
        else { runCatching { contentResolver.delete(uri, null, null) }; load() }
    }

    private fun thumb(u: Uri, w: Int, h: Int): Bitmap? = runCatching {
        if (Build.VERSION.SDK_INT >= 29) contentResolver.loadThumbnail(u, Size(w, h), null)
        else contentResolver.openInputStream(u)?.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = 4 }) }
    }.getOrNull()

    private fun lp(top: Int) = LinearLayout.LayoutParams(-1, -2).apply { topMargin = px(top) }
}
