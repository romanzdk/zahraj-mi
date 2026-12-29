import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";

export class ScoreView {
  private osmd: OpenSheetMusicDisplay | null = null;
  private last = { measure: 0, offset: 0 };
  private cursorVisible = false;

  constructor(private readonly container: HTMLElement) {}

  async show(musicXml: string): Promise<void> {
    try {
      await this.draw(musicXml);
    } catch (err) {
      // The previous song's score must not stay under the new melody.
      this.osmd = null;
      this.container.replaceChildren();
      throw err;
    }
  }

  private async draw(musicXml: string): Promise<void> {
    if (!this.osmd) {
      const { OpenSheetMusicDisplay } = await import("opensheetmusicdisplay");
      this.osmd = new OpenSheetMusicDisplay(this.container, {
        autoResize: true,
        backend: "svg",
        drawTitle: false,
        drawPartNames: false,
        drawingParameters: "compacttight",
        followCursor: true,
      });
      // The player decides what is played next; the cursor only looks up a written place.
      this.osmd.EngravingRules.CursorIgnoreRepetitions = true;
    }
    this.hideCursor();
    await this.osmd.load(musicXml);
    this.osmd.render();
  }

  /** Moves the highlight to the note `offset` quarter notes into the written measure. */
  moveTo(measure: number, offset: number): void {
    const cursor = this.osmd?.cursor;
    if (!cursor) return;
    const { last } = this;
    try {
      if (!this.cursorVisible || measure < last.measure || (measure === last.measure && offset < last.offset)) {
        cursor.reset();
        cursor.show();
        this.cursorVisible = true;
      }
      const { Iterator: at } = cursor;
      while (!at.EndReached && (at.CurrentMeasureIndex < measure ||
        (at.CurrentMeasureIndex === measure && at.CurrentRelativeInMeasureTimestamp.RealValue * 4 < offset - 1e-6))) {
        cursor.next();
      }
    } catch {
      // A score OSMD cannot walk should not stop the music.
    }
    this.last = { measure, offset };
  }

  hideCursor(): void {
    this.osmd?.cursor?.hide();
    this.cursorVisible = false;
  }
}
