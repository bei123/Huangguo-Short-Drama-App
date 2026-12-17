package uts.sdk.modules.hgLiquidGlass

import android.app.Activity
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import io.dcloud.uts.console
import io.dcloud.uts.setTimeout

/**
 * 把液态玻璃 TabBar 挂到 Activity content 底部。
 * 回调必须经 UTS setTimeout 抛回，才能安全调用 uni.switchTab。
 *
 * show/hide 都丢到主线程串行，并用 desiredVisible 避免：
 * Tab 页 show 与二级页 hide 交叉时，hide 后把刚挂上的栏卸掉且不再重建。
 *
 * 底边距必须用 WindowInsets（手势条真实高度）。
 * 冷启动若用 navigation_bar_height 资源，手势导航机会把栏顶得过高；
 * 切 Tab 后 insets 才就绪，所以要在每次 show / 布局后重算 margin。
 */
object GlassTabHost {
    private val TITLES = arrayOf("首页", "发现", "推荐", "我的")
    private val ICON_NAMES = arrayOf("hg_tab_home", "hg_tab_cate", "hg_tab_swipe", "hg_tab_mine")
    /** 深色主题选中色：香槟金 */
    private val TINT_DARK = Color.parseColor("#E8C27A")
    /** 浅色主题选中色：加深金，压在浅底上更清晰 */
    private val TINT_LIGHT = Color.parseColor("#8B6914")
    private const val EDGE_MARGIN_DP = 14
    private const val BOTTOM_GAP_DP = 10

    @Volatile
    private var tabBar: HgLiquidTabBar? = null

    @Volatile
    private var suppressCallback: Boolean = false

    @Volatile
    private var selectCallback: ((Number) -> Unit)? = null

    @Volatile
    private var desiredVisible: Boolean = false

    @Volatile
    private var lastTint: Int = TINT_DARK

    @Volatile
    private var attachedTabCount: Int = 0

    /** true=浅色界面 → 深色系统栏图标 + 底栏深色未选中色 */
    private var lightChrome: Boolean = false

    /**
     * 全局 edge-to-edge：内容铺到系统栏下，导航栏透明，露出系统手势小白条。
     * @param useLightChrome 浅色主题时为 true（深色图标）
     */
    fun enableImmersiveEdge(activity: Activity, useLightChrome: Boolean) {
        lightChrome = useLightChrome
        activity.runOnUiThread {
            applyImmersiveEdge(activity)
            val bar = tabBar
            if (bar != null) {
                applyTabChrome(bar)
            }
        }
    }

    /** 浅色：未选中图标/字改深色；深色：改回浅色 */
    private fun applyTabChrome(bar: HgLiquidTabBar) {
        try {
            val light = lightChrome
            // enableAdaptiveTint / overLight / glassTint 来自依赖 AAR，UTS 静态检查常看不见，反射调用
            invokeBarBool(bar, "setEnableAdaptiveTint", true)
            invokeBarBool(bar, "setOverLight", light)
            val tint = if (light) TINT_LIGHT else TINT_DARK
            lastTint = tint
            bar.selectedTintColor = tint
            invokeBarInt(
                bar,
                "setGlassTint",
                if (light) Color.parseColor("#E8EAEE") else Color.parseColor("#1A1D26")
            )
            console.log("[hg-lg] tab chrome light=" + light)
        } catch (t: Throwable) {
            console.log("[hg-lg] tab chrome fail " + t.message)
        }
    }

    private fun invokeBarBool(bar: HgLiquidTabBar, method: String, value: Boolean) {
        try {
            val m = bar.javaClass.getMethod(method, java.lang.Boolean.TYPE)
            m.invoke(bar, value)
        } catch (t: Throwable) {
            console.log("[hg-lg] " + method + " " + t.message)
        }
    }

    private fun invokeBarInt(bar: HgLiquidTabBar, method: String, value: Int) {
        try {
            val m = bar.javaClass.getMethod(method, Integer.TYPE)
            m.invoke(bar, value)
        } catch (t: Throwable) {
            console.log("[hg-lg] " + method + " " + t.message)
        }
    }

    private fun applyImmersiveEdge(activity: Activity) {
        try {
            val window = activity.window
            val light = lightChrome
            if (Build.VERSION.SDK_INT >= 30) {
                window.setDecorFitsSystemWindows(false)
            } else {
                @Suppress("DEPRECATION")
                window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS)
                @Suppress("DEPRECATION")
                window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION)
                @Suppress("DEPRECATION")
                window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
                @Suppress("DEPRECATION")
                val decor = window.decorView
                @Suppress("DEPRECATION")
                var flags = decor.systemUiVisibility
                flags = flags or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                flags = flags or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                flags = flags or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                if (light) {
                    flags = flags or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                    if (Build.VERSION.SDK_INT >= 26) {
                        flags = flags or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                    }
                } else {
                    flags = flags and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR.inv()
                    if (Build.VERSION.SDK_INT >= 26) {
                        flags = flags and View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR.inv()
                    }
                }
                decor.systemUiVisibility = flags
            }
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
            if (Build.VERSION.SDK_INT >= 29) {
                window.isNavigationBarContrastEnforced = false
            }
            if (Build.VERSION.SDK_INT >= 30) {
                val c = window.insetsController
                if (c != null) {
                    val mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or
                        WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    c.setSystemBarsAppearance(if (light) mask else 0, mask)
                }
            }
            console.log("[hg-lg] immersive edge on lightChrome=" + light)
        } catch (t: Throwable) {
            console.log("[hg-lg] immersive fail " + t.message)
        }
    }

    fun show(activity: Activity, selectedTint: Number, onSelect: (Number) -> Unit) {
        selectCallback = onSelect
        desiredVisible = true
        // 选中色由主题决定；入参保留兼容，浅色时用加深金
        lastTint = if (lightChrome) TINT_LIGHT else {
            val tintVal = selectedTint.toInt()
            if (tintVal == 0) TINT_DARK else tintVal
        }

        activity.runOnUiThread {
            if (!desiredVisible) {
                console.log("[hg-lg] show aborted, hidden preferred")
                return@runOnUiThread
            }
            // 每次挂栏前再声明一次，避免页面切换被框架改回
            applyImmersiveEdge(activity)
            ensureAttached(activity, lastTint)
            val bar = tabBar
            if (bar != null) {
                applyTabChrome(bar)
            }
        }
    }

    private fun ensureAttached(activity: Activity, tint: Int) {
        val existing = tabBar
        if (existing != null) {
            // Tab 数量变更时重建，避免旧按钮残留
            if (attachedTabCount != TITLES.size) {
                console.log("[hg-lg] tab count changed, rebuild")
                hideInternal()
            } else {
                val parent = existing.parent as? ViewGroup
                if (parent == null) {
                    console.log("[hg-lg] re-attach orphan tabbar")
                    existing.selectedTintColor = tint
                    attachBar(activity, existing)
                } else {
                    existing.selectedTintColor = tint
                    applyBottomMargin(activity, existing)
                    existing.bringToFront()
                    existing.visibility = android.view.View.VISIBLE
                    console.log("[hg-lg] refresh + bringToFront margin=" + currentBottomMargin(existing))
                }
                return
            }
        }

		val bar = HgLiquidTabBar(activity).apply {
            selectedTintColor = tint
        }
        invokeBarBool(bar, "setEnableAdaptiveTint", true)
        invokeBarBool(bar, "setOverLight", lightChrome)

        val items = ArrayList<com.example.liquidglass.LiquidGlassTabBar.TabItem>()
        val pkg = activity.packageName
        val res = activity.resources
        for (i in TITLES.indices) {
            var icon: Drawable? = null
            val id = res.getIdentifier(ICON_NAMES[i], "drawable", pkg)
            if (id != 0) {
                try {
                    icon = activity.getDrawable(id)
                } catch (_: Throwable) {
                }
            }
            items.add(
                com.example.liquidglass.LiquidGlassTabBar.TabItem(TITLES[i], icon)
            )
        }
        bar.setTabs(items)
        bar.onTabSelected = { index ->
            onNativeTabSelected(index)
        }

        attachBar(activity, bar)
        tabBar = bar
        attachedTabCount = TITLES.size
        console.log("[hg-lg] tabbar attached count=" + attachedTabCount + " margin=" + currentBottomMargin(bar))
    }

    private fun attachBar(activity: Activity, bar: HgLiquidTabBar) {
        val content = activity.window.decorView
            .findViewById<FrameLayout>(android.R.id.content) ?: return
        val density = activity.resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density + 0.5f).toInt()

        val lp = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.BOTTOM
            leftMargin = dp(EDGE_MARGIN_DP)
            rightMargin = dp(EDGE_MARGIN_DP)
            bottomMargin = dp(BOTTOM_GAP_DP) + navBarInset(activity)
        }
        bar.elevation = dp(12).toFloat()
        bar.isClickable = true
        bar.isFocusable = true
        if (bar.parent != null) {
            (bar.parent as ViewGroup).removeView(bar)
        }
        content.addView(bar, lp)
        // 冷启动 insets 常晚于首次 addView：布局后再校正，避免悬浮过高
        bar.post {
            if (desiredVisible && tabBar === bar) {
                applyBottomMargin(activity, bar)
            }
        }
        bar.postDelayed({
            if (desiredVisible && tabBar === bar) {
                applyBottomMargin(activity, bar)
            }
        }, 320)
        bar.postDelayed({
            if (desiredVisible && tabBar === bar) {
                applyBottomMargin(activity, bar)
            }
        }, 900)
    }

    private fun applyBottomMargin(activity: Activity, bar: HgLiquidTabBar) {
        val lp = bar.layoutParams as? FrameLayout.LayoutParams ?: return
        val density = activity.resources.displayMetrics.density
        val next = ((BOTTOM_GAP_DP * density + 0.5f).toInt()) + navBarInset(activity)
        if (lp.bottomMargin != next) {
            lp.bottomMargin = next
            bar.layoutParams = lp
            console.log("[hg-lg] bottomMargin -> " + next)
        }
    }

    private fun currentBottomMargin(bar: HgLiquidTabBar): Int {
        val lp = bar.layoutParams as? FrameLayout.LayoutParams ?: return -1
        return lp.bottomMargin
    }

    private fun onNativeTabSelected(index: Int) {
        if (suppressCallback) {
            console.log("[hg-lg] suppress " + index)
            return
        }
        console.log("[hg-lg] native select " + index)
        // 必须进 UTS 定时器上下文，才能安全调用 uni.switchTab
        setTimeout({
            val cb = selectCallback
            if (cb != null && !suppressCallback) {
                console.log("[hg-lg] fire callback " + index)
                cb(index)
            }
        }, 0)
    }

    fun setIndex(index: Number) {
        val bar = tabBar ?: return
        val act = bar.context as? Activity ?: return
        val idx = index.toInt()
		act.runOnUiThread {
            suppressCallback = true
            try {
                if (bar.selectedIndex != idx) {
                    bar.selectedIndex = idx
                }
            } finally {
                // 选中回调若是 post 出去的，要等它执行完再放开，避免校正下标又触发一次切页
                bar.post {
                    suppressCallback = false
                }
            }
        }
    }

    fun hide(activity: Activity?) {
        desiredVisible = false
        val act = activity
        if (act != null) {
            act.runOnUiThread {
                if (desiredVisible) {
                    console.log("[hg-lg] hide skipped, show preferred")
                    return@runOnUiThread
                }
                hideInternal()
            }
        } else {
            hideInternal()
        }
    }

    private fun hideInternal() {
        val bar = tabBar ?: return
        val parent = bar.parent as? ViewGroup
        parent?.removeView(bar)
        tabBar = null
        selectCallback = null
        attachedTabCount = 0
        console.log("[hg-lg] tabbar detached")
    }

    /**
     * 真实系统底栏/手势条高度。
     * 勿用 navigation_bar_height 资源：手势导航机上常仍是三键栏高度（~48dp），会把 Tab 顶飞。
     */
    private fun navBarInset(activity: Activity): Int {
        return try {
            val decor = activity.window.decorView
            if (Build.VERSION.SDK_INT >= 30) {
                val wi = decor.rootWindowInsets
                if (wi != null) {
                    val nav = wi.getInsets(WindowInsets.Type.navigationBars()).bottom
                    if (nav > 0) {
                        return nav
                    }
                    val mandatory = wi.getInsets(WindowInsets.Type.mandatorySystemGestures()).bottom
                    if (mandatory > 0) {
                        return mandatory
                    }
                    return 0
                }
            } else if (Build.VERSION.SDK_INT >= 23) {
                val wi = decor.rootWindowInsets
                if (wi != null) {
                    return wi.systemWindowInsetBottom
                }
            }
            // insets 尚未就绪时的兜底：宁可偏小，也不要用虚高的 dimen
            0
        } catch (_: Throwable) {
            0
        }
    }
}
