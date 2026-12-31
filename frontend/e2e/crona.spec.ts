import { test, expect, type Page } from '@playwright/test'

async function login(page:Page,key:string) {
  await page.goto('/?date=2026-12-07')
  await page.getByLabel('Ключ доступа').fill(key)
  await page.getByRole('button',{name:'Войти'}).click()
  await expect(page.getByRole('button',{name:'Выйти'})).toBeVisible()
}

test('Вход администратора, восемь отчётов, импорт и завершение сеанса', async ({page})=>{
  const key=process.env.CRONA_TEST_ADMIN
  if(!key) throw Error('Set CRONA_TEST_ADMIN for a local test server with examples/cafe.py data')
  const failures:string[]=[]
  page.on('pageerror',e=>failures.push(e.message))
  await login(page,key)
  await page.getByRole('link',{name:/Открыть отчёты компании Кафе у парка/}).first().click()
  await expect(page.getByText('Количество чеков')).toBeVisible()
  await expect(page.locator('.report-stats')).toContainText('18')
  for(const [tab,text] of [['Меню','Латте'],['Обслуживание','На что обратить внимание'],['Нагрузка','Человеко-часы'],['План смены','План по часам'],['Проверка смен','Как менялось ожидание в очереди'],['Закупки','Молоко'],['Показатели','Выше нормы']]){
    await page.getByRole('button',{name:tab,exact:true}).click()
    await expect(page.getByText(text,{exact:true})).toBeVisible()
    if(tab==='Закупки'){
      await expect(page.locator('.report-stats')).toContainText('285')
      if(process.env.CRONA_TEST_SCREEN) await page.screenshot({path:process.env.CRONA_TEST_SCREEN+'/purchase.png',fullPage:true})
    }
  }
  await page.reload()
  await expect(page.getByText('Количество чеков')).toBeVisible()
  await page.getByRole('button',{name:/Импорт данных/}).click()
  await page.getByLabel('Тип данных').selectOption('visitors')
  await page.locator('input[type=file]').setInputFiles({name:'gate.csv',mimeType:'text/csv',
    buffer:Buffer.from('source_id,external_id,observed_at,visitors\ntest,1,2025-01-01T10:00:00Z,8')})
  await page.getByRole('button',{name:'Загрузить',exact:true}).click()
  await expect(page.getByRole('status')).toContainText('Счётчики посетителей')
  await expect(page.locator('tbody tr').first()).toContainText('Счётчики посетителей')
  await page.getByRole('button',{name:'Выйти'}).click()
  await expect(page.getByLabel('Ключ доступа')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Ключ доступа')).toBeEnabled()
  expect(failures).toEqual([])
})

test('Узкий экран и доступ одной компании', async ({page})=>{
  const key=process.env.CRONA_TEST_COMPANY
  if(!key) throw Error('Set CRONA_TEST_COMPANY for an empty test business')
  await page.setViewportSize({width:375,height:812})
  await login(page,key)
  await expect(page.getByText('За этот день чеков пока нет.')).toBeVisible()
  await expect(page.getByText('Все компании')).toHaveCount(0)
  expect((await page.request.get('/api/businesses')).status()).toBe(403)
  await page.getByRole('button',{name:'Закупки'}).click()
  await expect(page.getByText(/Для плана нужны/)).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  if(process.env.CRONA_TEST_SCREEN) await page.screenshot({path:process.env.CRONA_TEST_SCREEN+'/mobile.png',fullPage:true})
})
