import * as hmUI from '@zos/ui'
import { px } from '@zos/utils'
import { getDeviceInfo } from '@zos/device'
import { COLORS } from './config'

export const { width: W, height: H } = getDeviceInfo()

export function text({ ellipsis, ...opts }) {
  return hmUI.createWidget(hmUI.widget.TEXT, {
    x: 0,
    w: W,
    h: px(50),
    color: COLORS.text,
    text_size: px(32),
    align_h: hmUI.align.CENTER_H,
    align_v: hmUI.align.CENTER_V,
    text_style: ellipsis ? hmUI.text_style.ELLIPSIS : hmUI.text_style.WRAP,
    ...opts,
  })
}

export function button({ x, y, label, onClick, w = px(320), h = px(76), size = px(32), color = COLORS.button }) {
  return hmUI.createWidget(hmUI.widget.BUTTON, {
    x: x === undefined ? (W - w) / 2 : x,
    y,
    w,
    h,
    radius: Math.round(h / 2),
    text: label,
    text_size: size,
    normal_color: color,
    press_color: COLORS.buttonPress,
    click_func: onClick,
  })
}

// Shorten a place name so it fits on a list button.
export function fit(name, max = 18) {
  const s = String(name || '')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

export function setText(widget, value) {
  widget.setProperty(hmUI.prop.TEXT, value)
}

export function setColor(widget, color) {
  widget.setProperty(hmUI.prop.COLOR, color)
}
