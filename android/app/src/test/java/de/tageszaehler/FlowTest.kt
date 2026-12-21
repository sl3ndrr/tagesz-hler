package de.tageszaehler

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.LooperMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [37], qualifiers = "de-rDE-w390dp-h844dp-port")
@LooperMode(LooperMode.Mode.PAUSED)
class FlowTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()

    @Test
    fun saveAndInspect() {
        ui.waitUntil(20000) {
            ui.onAllNodesWithText("Beispielansicht beenden").fetchSemanticsNodes().isNotEmpty()
        }
        val state = androidx.lifecycle.ViewModelProvider(ui.activity)[StateModel::class.java]
        val web =
            javaClass.getResourceAsStream("/austausch.json")!!.bufferedReader().use {
                it.readText()
            }
        val e = parseData(web).events.single()
        val input = java.io.File(ui.activity.cacheDir, "web.json").apply { writeText(web) }
        ui.runOnIdle { state.examine(input) }
        ui.waitUntil(15000) {
            ui.onAllNodesWithText("Übernehmen").fetchSemanticsNodes().isNotEmpty()
        }
        ui.onNodeWithText("Übernehmen").performClick()
        ui.onNodeWithText("Bestätigen").performClick()
        ui.waitUntil(15000) {
            ui.onAllNodesWithText("Jahrestag").fetchSemanticsNodes().isNotEmpty()
        }
        ui.onNodeWithText("Jahrestag").performClick()
        ui.onNodeWithText("Bearbeiten").assertExists()
        val active = state.sources().first()
        org.junit.Assert.assertEquals(e, parseData(active.readText()).events.single())
        val bytes = ui.activity.resources.openRawResource(R.drawable.sea).use { it.readBytes() }
        val picture = decodeImage(bytes)
        org.junit.Assert.assertTrue(picture.width in 100..1600)
        picture.recycle()
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun startAndNavigate() {
        ui.waitUntil(20000) {
            ui.onAllNodesWithText("Beispielansicht beenden").fetchSemanticsNodes().isNotEmpty()
        }
        if (System.getenv("TAGE_PREVIEW") == "1") {
            ui.runOnIdle {
                val root = ui.activity.window.decorView
                val bitmap =
                    android.graphics.Bitmap.createBitmap(
                        root.width,
                        root.height,
                        android.graphics.Bitmap.Config.ARGB_8888,
                    )
                root.draw(android.graphics.Canvas(bitmap))
                java.io.File("build/preview.png").outputStream().use {
                    bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it)
                }
            }
        }
        ui.onNodeWithContentDescription("Neues Ereignis").performClick()
        ui.onNodeWithText("Speichern").assertExists()
        ui.onNodeWithText("Name *").performTextInput("Jahrestag")
        ui.onNodeWithContentDescription("Zurück").performClick()
        ui.onNodeWithText("Entwurf fortsetzen").assertExists()
        ui.onNodeWithText("Rechner").performClick()
        ui.onNodeWithText("Daten tauschen").performClick()
        ui.onNodeWithText("Rückwärts").assertExists()
        ui.onNodeWithText("Einstellungen").performClick()
        ui.onNodeWithText("Akzentfarbe").assertExists()
        ui.onNodeWithText("Grün").performClick()
    }
}
