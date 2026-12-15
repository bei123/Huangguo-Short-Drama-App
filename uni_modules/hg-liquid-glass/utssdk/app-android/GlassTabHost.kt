package uts.sdk.modules.hgLiquidGlass

import android.app.Activity
import android.graphics.drawable.Drawable
import android.os.Build
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowInsets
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
    private val TITLES = arrayOf("首页", "发现", "刷", "搜索", "我的")
    private val ICON_NAMES = arrayOf("hg_tab_home", "hg_tab_cate", "hg_tab_swipe", "hg_tab_search", "hg_tab_mine")
    private const val DEFAULT_TINT = 0xFFE8C27A.toInt()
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
    private var lastTint: Int = DEFAULT_TINT

    @Volatile
    private var attachedTabCount: Int = 0

    fun show(activity: Activity, selectedTint: Number, onSelect: (Number) -> Unit) {
        selectCallback = onSelect
        desiredVisible = true
        val tintVal = selectedTint.toInt()
        lastTint = if (tintVal == 0) DEFAULT_TINT else tintVal

        activity.runOnUiThread {
            if (!desiredVisible) {
                console.log("[hg-lg] show aborted, hidden preferred")
                return@runOnUiThread
            }
            ensureAttached(activity, lastTint)
        }
    }

    private fun ensureAttached(activity: Activity, tint: Int) {
        val existing = tabBar
        if (existing != null) {
            // Tab 数量变更（如新增「刷」）时强制重建，避免旧 4 栏残留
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
                suppressCallback = false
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
