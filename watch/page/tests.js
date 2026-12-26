import { push } from '@zos/router'
import { px } from '@zos/utils'
import { BasePage } from '@zeppos/zml/base-page'
import { text, button } from '../shared/ui'
import { COLORS } from '../shared/config'

Page(
  BasePage({
    build() {
      text({ y: px(40), h: px(44), text: 'Tests', text_size: px(34), color: COLORS.accent })
      button({ y: px(92), h: px(70), label: 'GPS test', onClick: () => push({ url: 'page/gps' }) })
      button({ y: px(170), h: px(70), label: 'Map + buzz demo', onClick: () => push({ url: 'page/map' }) })
      button({ y: px(248), h: px(70), label: 'Server test', onClick: () => push({ url: 'page/server' }) })
      button({
        y: px(330),
        h: px(60),
        w: px(300),
        size: px(22),
        label: 'Map-only demo',
        onClick: () => push({ url: 'page/free', params: JSON.stringify({ demo: true, dest: { name: 'Guduvanchery', lat: 12.8454, lon: 80.0611 } }) }),
      })
    },
  }),
)
