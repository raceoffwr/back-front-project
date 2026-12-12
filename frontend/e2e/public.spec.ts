import {test, expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'

// Run with CRONA_PUBLIC_TEST=1 against a static server serving build:public.
test.skip(process.env.CRONA_PUBLIC_TEST!=='1','Public distribution only')

test('Демо без ключа, семь отчётов и локальные изменения',async ({page,browser})=>{
  test.setTimeout(80000)
  const sent:string[]=[]
  const company = 'Кофейня на углу'
  const receipt = 'crona-example-20261207'
  page.on('request',req=>{
    const url = new URL(req.url())
    const content = [req.url(), req.postData() ?? '', JSON.stringify(req.headers())].join(' ')
    const containsData = [receipt,company,encodeURIComponent(company)].some(value=>content.includes(value))
    // The host can run its own Cloudflare challenge. Still check its payload.
    const hostCheck = url.origin===new URL(process.env.CRONA_TEST_URL!).origin &&
      url.pathname.startsWith('/cdn-cgi/challenge-platform/')
    if (containsData || url.pathname.startsWith('/api/') || (req.method()!=='GET' && !hostCheck)) {
      sent.push(req.method()+' '+url.pathname.split('/')[1])
    }
  })
  page.on('pageerror',err=>console.log(err.message))
  page.on('console',msg=>{if(msg.type()==='error') console.log(msg.text().slice(0,200))})
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Кафе у парка'})).toBeVisible()
  await expect(page.locator('.report-stats')).toContainText('166')
  if(process.env.CRONA_TEST_SCREEN) await page.screenshot({path:process.env.CRONA_TEST_SCREEN+'/web-public.png',fullPage:true})
  await page.getByRole('button',{name:'6 дек',exact:true}).click()
  await expect(page.locator('.report-stats')).not.toContainText('166')
  await page.getByRole('button',{name:'7 дек',exact:true}).click()
  for (const [tab,text] of [['Меню','Латте'],['Обслуживание','На что обратить внимание'],['Нагрузка','Человеко-часы'],['План смены','План по часам'],['Закупки','Молоко'],['Показатели','Выше нормы']]){
    await page.getByRole('button',{name:tab,exact:true}).click()
    await expect(page.getByText(text,{exact:true})).toBeVisible()
  }
  await page.getByRole('button',{name:'Импорт данных'}).click()
  const download=page.waitForEvent('download')
  await page.getByRole('link',{name:/Скачать пример чека/}).click()
  const file=await download
  await page.locator('input[type=file]').setInputFiles({
    name:file.suggestedFilename(),mimeType:'application/json',
    buffer:await readFile(await file.path()),
  })
  await page.getByRole('button',{name:'Загрузить',exact:true}).click()
  await expect(page.getByRole('status')).toContainText('добавлено 1',{timeout:45000})
  await page.getByRole('button',{name:'К отчётам'}).click()
  await expect(page.locator('.report-stats')).toContainText('167')
  await page.getByRole('link',{name:'Все компании'}).click()
  await page.getByLabel('Название компании').fill(company)
  await page.getByRole('button',{name:'Добавить',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Кофейня на углу'})).toBeVisible()
  await expect(page.getByText('За этот день чеков пока нет.')).toBeVisible()
  const other=await browser.newPage({viewport:{width:375,height:810}})
  await other.goto(process.env.CRONA_TEST_URL!)
  await expect(other.locator('.report-stats')).toContainText('166')
  expect(await other.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  if(process.env.CRONA_TEST_SCREEN) await other.screenshot({path:process.env.CRONA_TEST_SCREEN+'/web-mobile.png',fullPage:true})
  await other.close()
  await page.reload()
  await expect(page.getByRole('heading',{name:'Кафе у парка'})).toBeVisible()
  await expect(page.locator('.report-stats')).toContainText('166')
  expect(sent).toEqual([])
})
