package com.spacehead.randomlock

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Outline
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import java.text.SimpleDateFormat
import java.util.*

/** Tiny design system: one palette, one type scale, consistent shapes. */
object Ui {
    val BG = Color.parseColor("#09090B")
    val SURFACE = Color.parseColor("#141418")
    val SURFACE2 = Color.parseColor("#1C1C22")
    val LINE = Color.parseColor("#26262E")
    val TEXT = Color.parseColor("#F5F4F8")
    val MUTED = Color.parseColor("#8B8A96")
    val ACCENT = Color.parseColor("#D7C9FF")
    val GOOD = Color.parseColor("#8FE3B0")

    fun Context.px(v: Int) = (v * resources.displayMetrics.density).toInt()

    fun Context.text(t: CharSequence, size: Float, color: Int = TEXT, weight: String = "sans-serif") =
        TextView(this).apply { text = t; textSize = size; setTextColor(color); typeface = Typeface.create(weight, Typeface.NORMAL) }

    fun Context.title(t: String) = text(t, 30f, TEXT, "sans-serif-light").apply { setLineSpacing(0f, 1.05f) }
    fun Context.eyebrow(t: String) = text(t.uppercase(), 11f, MUTED, "sans-serif-medium").apply { letterSpacing = 0.22f }
    fun Context.body(t: String) = text(t, 15f, MUTED).apply { setLineSpacing(0f, 1.25f) }

    fun round(color: Int, radius: Float, stroke: Int = 0, strokeColor: Int = LINE) =
        GradientDrawable().apply { cornerRadius = radius; setColor(color); if (stroke > 0) setStroke(stroke, strokeColor) }

    fun scrim() = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(0x66000000, 0x00000000, 0x00000000, 0x88000000.toInt()))

    /** Primary (filled) or secondary (outlined) button with a subtle press animation. */
    fun Context.button(t: String, primary: Boolean, onClick: () -> Unit) =
        text(t, 15f, if (primary) BG else TEXT, "sans-serif-medium").apply {
            gravity = Gravity.CENTER
            background = if (primary) round(ACCENT, px(100).toFloat()) else round(Color.TRANSPARENT, px(100).toFloat(), px(1), LINE)
            minHeight = px(54); setPadding(px(20), 0, px(20), 0)
            isClickable = true; isFocusable = true
            setOnClickListener { v ->
                v.animate().scaleX(0.97f).scaleY(0.97f).setDuration(60).withEndAction {
                    v.animate().scaleX(1f).scaleY(1f).setDuration(120).start()
                }.start()
                onClick()
            }
        }

    fun View.rounded(radius: Float) {
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(v: View, o: Outline) = o.setRoundRect(0, 0, v.width, v.height, radius)
        }
        clipToOutline = true
    }

    /** A phone-shaped lockscreen preview with live clock overlay. */
    fun Context.phonePreview(bmp: Bitmap?, widthDp: Int): FrameLayout {
        val w = px(widthDp); val h = (w * 2.1f).toInt()
        val frame = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(w, h)
            background = round(SURFACE2, px(28).toFloat(), px(3), Color.parseColor("#2E2E38"))
            rounded(px(28).toFloat())
        }
        frame.addView(ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP; setImageBitmap(bmp); tag = "img"
        }, FrameLayout.LayoutParams(-1, -1))
        frame.addView(View(this).apply { background = scrim() }, FrameLayout.LayoutParams(-1, -1))
        val now = Date()
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, (h * 0.12f).toInt(), 0, 0)
        }
        col.addView(text(SimpleDateFormat("H:mm", Locale.getDefault()).format(now), widthDp / 4.2f, Color.WHITE, "sans-serif-thin"))
        col.addView(text(SimpleDateFormat("EEE, d MMM", Locale.getDefault()).format(now), widthDp / 18f, Color.WHITE))
        frame.addView(col, FrameLayout.LayoutParams(-1, -2))
        return frame
    }
}
