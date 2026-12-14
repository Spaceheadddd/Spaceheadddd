package com.spacehead.randomlock

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.spacehead.randomlock.Ui.body
import com.spacehead.randomlock.Ui.button
import com.spacehead.randomlock.Ui.eyebrow
import com.spacehead.randomlock.Ui.phonePreview
import com.spacehead.randomlock.Ui.px
import com.spacehead.randomlock.Ui.text
import com.spacehead.randomlock.Ui.title

/** Guided setup: one screen per step, each with a one-tap fix and a live ✓ status. */
class OnboardingActivity : BaseActivity() {
    private enum class Step { WELCOME, PHOTOS, ADD, OVERLAY, BATTERY, SAMSUNG, DONE }
    private var step = Step.WELCOME
    private lateinit var root: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setBackgroundColor(Ui.BG)
            setPadding(px(26), px(28), px(26), px(26))
        }
        setContentView(root)
    }

    override fun onResume() { super.onResume(); render() }
    override fun onRequestPermissionsResult(rc: Int, p: Array<out String>, r: IntArray) = render()
    override fun onPhotosChanged() = render()

    private fun steps(): List<Step> = Step.values().filter {
        when (it) {
            Step.SAMSUNG -> Setup.isSamsung()
            else -> true
        }
    }

    private fun render() {
        root.removeAllViews()
        val list = steps()
        val i = list.indexOf(step)

        // progress bar
        val bar = LinearLayout(this)
        list.forEachIndexed { k, _ ->
            bar.addView(View(this).apply {
                background = Ui.round(if (k <= i) Ui.ACCENT else Ui.LINE, px(2).toFloat())
            }, LinearLayout.LayoutParams(0, px(3), 1f).apply { marginEnd = px(4) })
        }
        root.addView(bar)

        val content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, px(34), 0, 0) }
        root.addView(ScrollView(this).apply { isVerticalScrollBarEnabled = false; addView(content) },
            LinearLayout.LayoutParams(-1, 0, 1f))

        fun head(n: String, t: String, b: String) {
            content.addView(eyebrow(n))
            content.addView(title(t).apply { setPadding(0, px(10), 0, px(12)) })
            content.addView(body(b))
        }
        fun action(label: String, done: Boolean, run: () -> Unit) {
            content.addView(if (done) statusRow("$label  ✓") else button(label, true, run),
                LinearLayout.LayoutParams(-1, -2).apply { topMargin = px(26) })
        }
        fun secondary(label: String, run: () -> Unit) =
            content.addView(button(label, false, run), LinearLayout.LayoutParams(-1, -2).apply { topMargin = px(12) })

        val stepNo = "Step ${i + 1} of ${list.size}"
        when (step) {
            Step.WELCOME -> {
                val hero = FrameLayout(this)
                hero.addView(phonePreview(null, 170).apply { background = Ui.round(Ui.SURFACE2, px(28).toFloat(), px(3), Color.parseColor("#2E2E38")) },
                    FrameLayout.LayoutParams(px(170), (px(170) * 2.1f).toInt(), Gravity.CENTER))
                content.addView(hero, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = px(30) })
                head("Welcome", "A new lockscreen,\nevery time you wake.",
                    "Each time you wake your phone, a random photo from your set appears for a moment, then fades to reveal your normal lockscreen.\n\nRandomLock never changes your wallpaper, so your Samsung multi-pack, clock, widgets, shortcuts and fingerprint unlock stay exactly as they are.")
            }
            Step.PHOTOS -> {
                head(stepNo, "Allow photo access", "RandomLock creates a “${Album.NAME}” album in your Gallery. It needs access to read the photos in it.")
                action("Allow access", Setup.hasPhotos(this)) { Setup.askPhotos(this) }
            }
            Step.ADD -> {
                val n = Album.list(this).size
                head(stepNo, "Add your photos",
                    "Pick photos here, or later move any photo into the “${Album.NAME}” album in Samsung Gallery. Anything in that album joins the rotation automatically.")
                content.addView(text("$n photo${if (n == 1) "" else "s"} in album", 14f, if (n > 0) Ui.GOOD else Ui.MUTED).apply { setPadding(0, px(18), 0, 0) })
                action("Pick from gallery", false) { pickPhotos() }
            }
            Step.OVERLAY -> {
                head(stepNo, "Show over the lockscreen",
                    "Android needs “Display over other apps” so the photo can appear when you wake the phone.\n\nOn the next screen, find RandomLock and turn it on, then come back.")
                action("Open setting", Setup.hasOverlay(this)) { Setup.openOverlay(this) }
            }
            Step.BATTERY -> {
                head(stepNo, "Keep it running",
                    "RandomLock does nothing until the screen turns off, so its battery use is close to zero. Allowing it to run in the background stops Android from closing it.")
                action("Allow background", Setup.hasBattery(this)) { Setup.openBattery(this) }
            }
            Step.SAMSUNG -> {
                    head(stepNo, "Samsung: one more thing",
                        "In Battery → Background usage limits, make sure RandomLock is not in “Sleeping apps” or “Deep sleeping apps”.\n\nYour lockscreen and multi-pack stay as they are.")
                secondary("Open battery settings") { Setup.openSleepingApps(this) }
            }
            Step.DONE -> {
                head("All set", "You're ready.", "Tap Start, then turn your screen off and on again to see it.")
            }
        }

        // footer nav
        val nav = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL; setPadding(0, px(16), 0, 0) }
        if (i > 0) nav.addView(text("Back", 15f, Ui.MUTED, "sans-serif-medium").apply {
            setPadding(px(4), px(16), px(24), px(16)); setOnClickListener { step = list[i - 1]; render() }
        })
        nav.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        val last = step == Step.DONE
        nav.addView(button(if (last) "Start" else if (step == Step.WELCOME) "Get started" else "Continue", true) {
            if (last) finishSetup() else { step = list[i + 1]; render() }
        }.apply { minWidth = px(150) })
        root.addView(nav)
    }

    private fun statusRow(t: String) = text(t, 15f, Ui.GOOD, "sans-serif-medium").apply {
        gravity = Gravity.CENTER; minHeight = px(54)
        background = Ui.round(Ui.SURFACE, px(100).toFloat())
    }

    private fun finishSetup() {
        Prefs.setOnboarded(this, true)
        if (Album.list(this).isNotEmpty()) {
            Prefs.setEnabled(this, true)
            ShuffleService.start(this)
        }
        startActivity(Intent(this, MainActivity::class.java)); finish()
    }
}
