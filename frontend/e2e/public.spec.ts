import {test, expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'

// Run with CRONA_PUBLIC_TEST=1 against a static server serving build:public.
test.skip(process.env.CRONA_PUBLIC_TEST!=='1','Public distribution only')

test('Открытая ссылка кампуса не предлагает ввод пароля',async ({page,request})=>{
  test.skip(process.env.CRONA_HTTP_DEMO!=='1','Standalone campus HTTP deployment only')
  const calls:string[]=[]
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if(path.startsWith('/api/cloud/')) calls.push(path)
  })
  await page.goto('/?account=1')
  expect(await page.evaluate(()=>window.isSecureContext)).toBe(false)
  await expect(page.getByRole('heading',{name:'Кафе у парка'})).toBeVisible()
  await expect(page.locator('.report-stats')).toContainText('166')
  await expect(page.locator('input[type=password]')).toHaveCount(0)
  await expect(page.getByRole('link',{name:'Личный кабинет'})).toHaveCount(0)
  expect(calls).toEqual([])
  const result=await request.get('/api/cloud/account',{headers:{'X-Crona-Request':'1'}})
  expect(result.status()).toBe(403)
  expect(result.headers()['cache-control']).toContain('no-store')
})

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
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00+03:00'))
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Кафе у парка'})).toBeVisible()
  await expect(page.locator('.report-stats')).toContainText('166')
  await expect(page.locator('.sales-stats')).toContainText('354,52')
  await expect(page.locator('.sales-stats .loss').first()).toContainText('2,7')
  const compare=page.getByRole('checkbox',{name:'Сравнить с прошлой неделей'})
  await expect(compare).toBeChecked()
  await expect(page.locator('.bar.previous')).toHaveCount(24)
  await expect(page.locator('.sales-legend')).toContainText('30 ноября')
  const downloadSales=async()=>{
    const pending=page.waitForEvent('download')
    await page.getByRole('button',{name:'Скачать CSV для Excel'}).click()
    const csv=await pending
    const contents=await readFile(await csv.path(),'utf8')
    expect(contents.startsWith('\uFEFFНачало часа (МСК);')).toBe(true)
    const rows=contents.trim().split('\r\n')
    expect(rows).toHaveLength(26)
    expect(rows[1]).toMatch(/^00:00;/)
    expect(rows[24]).toMatch(/^23:00;/)
    return rows
  }
  const compared=await downloadSales()
  expect(compared[0]).toContain('2026-11-30')
  expect(compared.at(-1)).toBe('Итого;166;58850,00;170;60490,00')
  await page.getByRole('button',{name:'Выручка',exact:true}).click()
  await page.locator('.hour-details summary').click()
  await expect(page.locator('.hour-details tbody tr')).toHaveCount(24)
  await expect(page.locator('.hour-details tbody tr').nth(12).locator('td')).toHaveCount(4)
  await page.locator('.hour-details summary').click()
  await compare.uncheck()
  await expect(page.locator('.bar.previous')).toHaveCount(0)
  expect((await downloadSales()).at(-1)).toBe('Итого;166;58850,00')
  await compare.check()
  await page.getByRole('button',{name:'Чеки',exact:true}).click()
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
  expect((await downloadSales()).at(-1)).toBe('Итого;167;59140,00;170;60490,00')
  await page.getByRole('link',{name:'Все компании'}).click()
  await page.getByLabel('Название компании').fill(company)
  await page.getByRole('button',{name:'Добавить',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Кофейня на углу'})).toBeVisible()
  await expect(page.getByText('За этот день чеков пока нет.')).toBeVisible()
  await expect(compare).toHaveCount(0)
  const other=await browser.newPage({viewport:{width:375,height:810}})
  await other.goto(process.env.CRONA_TEST_URL!)
  await expect(other.locator('.report-stats')).toContainText('166')
  await other.locator('.hour-details summary').click()
  expect(await other.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  if(process.env.CRONA_TEST_SCREEN) await other.screenshot({path:process.env.CRONA_TEST_SCREEN+'/web-mobile.png',fullPage:true})
  await other.close()
  await page.clock.setFixedTime(new Date('2026-12-07T15:00:00+03:00'))
  await page.reload()
  await expect(page.getByRole('heading',{name:'Кафе у парка'})).toBeVisible()
  await expect(page.locator('.report-stats')).toContainText('166')
  await expect(compare).toHaveCount(0)
  await expect(page.getByText('Сравнение появится после завершения дня.')).toBeVisible()
  expect(sent).toEqual([])
})
