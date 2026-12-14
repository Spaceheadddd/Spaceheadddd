package com.spacehead.randomlock

import android.content.Context

object Prefs {
    private fun p(c: Context) = c.getSharedPreferences("randomlock", Context.MODE_PRIVATE)
    fun enabled(c: Context) = p(c).getBoolean("enabled", false)
    fun setEnabled(c: Context, v: Boolean) = p(c).edit().putBoolean("enabled", v).apply()
    fun last(c: Context) = p(c).getLong("last", -1)
    fun setLast(c: Context, v: Long) = p(c).edit().putLong("last", v).apply()
    fun showSeconds(c: Context) = p(c).getInt("secs", 4)
    fun setShowSeconds(c: Context, v: Int) = p(c).edit().putInt("secs", v).apply()
    fun onboarded(c: Context) = p(c).getBoolean("onboarded", false)
    fun setOnboarded(c: Context, v: Boolean) = p(c).edit().putBoolean("onboarded", v).apply()
}
