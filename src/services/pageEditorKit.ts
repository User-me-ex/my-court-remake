import { classRegistry, Textbox } from 'fabric';

export * from './pageDocSizes';

export type TextBoxOptions = {
  boxFill?: string;
  boxBorder?: string;
  boxBorderWidth?: number;
  boxRadius?: number;
  boxPadding?: number;
  [key: string]: unknown;
};

/**
 * A Word-style text box: an editable Fabric Textbox that draws a rounded
 * rectangle behind the text with its own fill, outline colour, width and corner radius.
 */
export class TextBox extends Textbox {
  static type = 'TextBox';
  static customProperties = ['boxFill', 'boxBorder', 'boxBorderWidth', 'boxRadius', 'boxPadding'];

  boxFill: string = '#ffffff';
  boxBorder: string = '#2563eb';
  boxBorderWidth: number = 2;
  boxRadius: number = 12;
  boxPadding: number = 16;

  constructor(text: string, options: TextBoxOptions = {}) {
    super(text, options as Record<string, unknown>);
    this.objectCaching = false;
    if (typeof options.boxFill === 'string') this.boxFill = options.boxFill;
    if (typeof options.boxBorder === 'string') this.boxBorder = options.boxBorder;
    if (typeof options.boxBorderWidth === 'number') this.boxBorderWidth = options.boxBorderWidth;
    if (typeof options.boxRadius === 'number') this.boxRadius = options.boxRadius;
    if (typeof options.boxPadding === 'number') this.boxPadding = options.boxPadding;
    this.padding = this.boxPadding;
  }

  _renderBackground(ctx: CanvasRenderingContext2D) {
    const dim = this._getNonTransformedDimensions();
    const pad = Math.max(0, this.boxPadding || 0);
    const width = dim.x + pad * 2;
    const height = dim.y + pad * 2;
    const left = -width / 2;
    const top = -height / 2;
    const radius = Math.max(0, Math.min(this.boxRadius || 0, width / 2, height / 2));
    const drawPath = () => {
      ctx.beginPath();
      if (radius > 0 && typeof ctx.roundRect === 'function') ctx.roundRect(left, top, width, height, radius);
      else ctx.rect(left, top, width, height);
    };
    ctx.save();
    if (this.boxFill && this.boxFill !== 'transparent') {
      ctx.fillStyle = this.boxFill;
      drawPath();
      ctx.fill();
    }
    if (this.boxBorder && this.boxBorder !== 'transparent' && this.boxBorderWidth > 0) {
      ctx.strokeStyle = this.boxBorder;
      ctx.lineWidth = this.boxBorderWidth;
      drawPath();
      ctx.stroke();
    }
    ctx.restore();
  }
}

classRegistry.setClass(TextBox, 'TextBox');

export const isTextBox = (obj: unknown): obj is TextBox => obj instanceof TextBox;

export const fabricObjectType = (obj: unknown): string => {
  const anyObj = obj as { type?: string; constructor?: { type?: string } } | null;
  return anyObj?.type || anyObj?.constructor?.type || '';
};
