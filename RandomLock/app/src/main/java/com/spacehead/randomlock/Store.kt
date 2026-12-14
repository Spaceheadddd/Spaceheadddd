package com.spacehead.randomlock

import android.content.Context

/** Persists the user's selected images and settings. */
object Store {
    private const val PREFS = "randomlock"
    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun images(c: Context): List<String> =
        prefs(c).getString("images", "")!!.split('\n').filter { it.isNotBlank() }

    fun setImages(c: Context, list: List<String>) =
        prefs(c).edit().putString("images", list.distinct().joinToString("\n")).apply()

    var Context.enabled: Boolean
        get() = prefs(this).getBoolean("enabled", false)
        set(v) { prefs(this).edit().putBoolean("enabled", v).apply() }

    var Context.lastIndex: Int
        get() = prefs(this).getInt("last", -1)
        set(v) { prefs(this).edit().putInt("last", v).apply() }
}
