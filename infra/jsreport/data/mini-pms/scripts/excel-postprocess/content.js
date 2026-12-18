async function afterRender(req, res) {
  const jsreport = require('jsreport-proxy')
  // Başlık ilk satırda. Boş raporda açıklama satırını filtreye katma.
  const last = (req.data.exceedances?.length ?? 0) + 1

  // html-to-xlsx çıktısına sabit başlık ve filtre ekle.
  const result = await jsreport.render({
    template: {
      engine: 'handlebars',
      recipe: 'xlsx',
      xlsx: { templateAsset: { content: res.content.toString('base64'), encoding: 'base64' } },
      content: `
        {{#xlsxMerge "xl/worksheets/sheet1.xml" "worksheet"}}
          <worksheet>
            <sheetViews><sheetView workbookViewId="0">
              <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
            </sheetView></sheetViews>
            <autoFilter ref="A1:F${last}"/>
          </worksheet>
        {{/xlsxMerge}}
        {{xlsxPrint}}`
    }
  })
  res.content = result.content
}