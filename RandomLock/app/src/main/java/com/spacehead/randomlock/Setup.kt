package com.spacehead.randomlock

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

/** Every permission/setting the app needs, with a one-tap deep link to fix it. */
object Setup {
    fun isSamsung() = Build.MANUFACTURER.equals("samsung", true)

    fun readPerm() = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES
        else Manifest.permission.READ_EXTERNAL_STORAGE

    fun hasPhotos(a: Activity) = a.checkSelfPermission(readPerm()) == PackageManager.PERMISSION_GRANTED
    fun hasNotif(a: Activity) = Build.VERSION.SDK_INT < 33 ||
        a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    fun hasBattery(a: Activity) = a.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(a.packageName)
    fun hasOverlay(a: Activity) = Settings.canDrawOverlays(a)

    fun askPhotos(a: Activity) {
        val p = mutableListOf(readPerm())
        if (Build.VERSION.SDK_INT >= 33) p += Manifest.permission.POST_NOTIFICATIONS
        if (Build.VERSION.SDK_INT <= 28) p += Manifest.permission.WRITE_EXTERNAL_STORAGE
        a.requestPermissions(p.toTypedArray(), 10)
    }

    @SuppressLint("BatteryLife")
    fun openBattery(a: Activity) = open(a,
        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${a.packageName}")),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${a.packageName}")))

    fun openOverlay(a: Activity) = open(a,
        Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${a.packageName}")))

    /** Samsung: Settings → Lock screen. */
    fun openLockSettings(a: Activity) = open(a,
        Intent().setClassName("com.android.settings", "com.android.settings.Settings\$LockscreenSettingsActivity"),
        Intent("android.settings.LOCK_SCREEN_SETTINGS"),
        Intent(Settings.ACTION_SECURITY_SETTINGS))

    /** Samsung: Battery → Background usage limits. */
    fun openSleepingApps(a: Activity) = open(a,
        Intent().setClassName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
        Intent().setClassName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${a.packageName}")))

    /** Samsung's lock-screen wallpaper picker, to re-apply a multi-pack. */
    fun openWallpaperPicker(a: Activity) = open(a,
        Intent().setClassName("com.sec.android.app.wallpaperchooser", "com.sec.android.app.wallpaperchooser.WallpaperChooserActivity"),
        Intent(Intent.ACTION_SET_WALLPAPER))

    fun openAlbumInGallery(a: Activity) = open(a,
        Intent(Intent.ACTION_VIEW).setType("image/*").setPackage("com.sec.android.gallery3d"),
        Intent(Intent.ACTION_VIEW).setType("image/*"))

    private fun open(a: Activity, vararg intents: Intent) {
        for (i in intents) if (runCatching { a.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
    }
}
