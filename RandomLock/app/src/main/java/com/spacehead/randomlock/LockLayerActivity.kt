package com.spacehead.randomlock

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.*
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.*
import java.util.concurrent.Executors

/**
 * "Layer" mode: a full-screen photo shown ON TOP of the lockscreen when the phone wakes.
 * The real system lockscreen (e.g. a Samsung multi-pack) is never modified — swipe up and it's there.
 * This is also the base for future interactive / motion-based wake-up experiences.
 */
class LockLayerActivity : Activity() {
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var clock: TextView
    private lateinit var date: TextView
    private val tick = object : Runnable {
        override fun run() { updateClock(); clock.postDelayed(this, 15_000) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        else @Suppress("DEPRECATION") window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT

        val d = resources.displayMetrics.density
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        val img = ImageView(this).apply { scaleType = ImageView.ScaleType.CENTER_CROP; alpha = 0f }
        root.addView(img, FrameLayout.LayoutParams(-1, -1))
        root.addView(View(this).apply { background = Ui.scrim() }, FrameLayout.LayoutParams(-1, -1))
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, (110 * d).toInt(), 0, 0)
        }
        clock = TextView(this).apply {
            textSize = 88f; setTextColor(Color.WHITE); typeface = Typeface.create("sans-serif-thin", Typeface.NORMAL)
            setShadowLayer(16f, 0f, 2f, 0x55000000)
        }
        date = TextView(this).apply {
            textSize = 16f; setTextColor(Color.WHITE); letterSpacing = 0.05f
            setShadowLayer(10f, 0f, 1f, 0x55000000)
        }
        top.addView(clock); top.addView(date)
        root.addView(top, FrameLayout.LayoutParams(-1, -2))
        val hint = TextView(this).apply {
            text = "Tap to reveal lockscreen"; textSize = 13f; setTextColor(0xCCFFFFFF.toInt()); letterSpacing = 0.15f
            gravity = Gravity.CENTER
        }
        root.addView(hint, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { bottomMargin = (56 * d).toInt() })
        hint.animate().translationY(-10 * d).setDuration(900).withEndAction { hint.animate().translationY(0f).setDuration(900).start() }.start()

        // Swipe up (or tap twice) to reveal the real lockscreen underneath.
        var startY = 0f
        root.setOnTouchListener { v, e ->
            when (e.action) {
                MotionEvent.ACTION_DOWN -> startY = e.rawY
                MotionEvent.ACTION_MOVE -> v.translationY = minOf(0f, e.rawY - startY)
                MotionEvent.ACTION_UP -> if (startY - e.rawY > 120 * d) dismissUp(v)
                    else if (startY - e.rawY < 10 * d) reveal(v)
                    else v.animate().translationY(0f).setDuration(200).start()
            }
            true
        }
        setContentView(root)
        updateClock()

        // Never block the real lockscreen: tap anywhere = reveal it now, and it reveals
        // itself after a few seconds so camera, phone, clock, widgets & fingerprint are all there.
        root.setOnClickListener { reveal(root) }
        root.postDelayed({ reveal(root) }, Prefs.showSeconds(this) * 1000L)
        // Fingerprint / face unlock → go away instantly.
        registerReceiver(unlocked, android.content.IntentFilter(Intent.ACTION_USER_PRESENT))

        io.execute {
            val bmp = WallpaperChanger.next(this)?.let { WallpaperChanger.decodeFor(this, it) }
            runOnUiThread {
                if (bmp == null) finish() else { img.setImageBitmap(bmp); img.animate().alpha(1f).setDuration(350).start() }
            }
        }
    }

    private val unlocked = object : android.content.BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) = finish()
    }
    private var revealing = false
    private fun reveal(v: View) {
        if (revealing || isFinishing) return
        revealing = true
        v.animate().alpha(0f).setDuration(450).withEndAction { finish() }.start()
    }

    private fun dismissUp(v: View) =
        v.animate().translationY(-v.height.toFloat()).alpha(0f).setDuration(220).withEndAction { finish() }.start()

    private fun updateClock() {
        val now = Date()
        clock.text = SimpleDateFormat(if (android.text.format.DateFormat.is24HourFormat(this)) "HH:mm" else "h:mm", Locale.getDefault()).format(now)
        date.text = SimpleDateFormat("EEEE, d MMMM", Locale.getDefault()).format(now)
    }

    override fun onResume() { super.onResume(); clock.post(tick) }
    override fun onPause() { super.onPause(); clock.removeCallbacks(tick) }
    override fun onDestroy() { runCatching { unregisterReceiver(unlocked) }; io.shutdown(); super.onDestroy() }
    override fun finish() { super.finish(); overridePendingTransition(0, android.R.anim.fade_out) }

    companion object {
        fun canShow(c: Context) = Settings.canDrawOverlays(c)
        fun show(c: Context) {
            if (!canShow(c)) return
            c.startActivity(Intent(c, LockLayerActivity::class.java).addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
        }
    }
}
