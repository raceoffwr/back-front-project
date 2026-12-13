import {test, expect, type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'

const base = process.env.CRONA_TEST_URL || ''
// Only the Sites loopback development server provides a test identity.
test.skip(process.env.CRONA_CLOUD_TEST!=='1' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base),'Local Sites preview only')

async function login(page:Page) {
  await page.goto('/?account=1')
  await page.getByRole('link',{name:'Войти через ChatGPT'}).click()
  const register=page.getByRole('button',{name:'Создать кабинет'})
  const title=page.getByRole('heading',{name:'Мои компании'})
  await expect(register.or(title)).toBeVisible({timeout:15000})
  if (await register.isVisible()) await register.click()
  await expect(title).toBeVisible()
}

test('Приватный кабинет, запись в D1, повторный вход с другого устройства',async({page,browser})=>{
  test.setTimeout(110000)
  const name='Кафе '+randomUUID().slice(0,8)
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('/')
  await expect(page.getByRole('link',{name:'Личный кабинет'})).toBeVisible()
  await expect(page.locator('.report-stats')).toContainText('166')
  await login(page)
  await expect(page.getByText('Кафе у парка',{exact:true})).toHaveCount(0)
  await page.getByLabel('Название компании').fill(name)
  await page.getByRole('button',{name:'Добавить',exact:true}).click()
  await expect(page.getByRole('heading',{name})).toBeVisible()
  await page.getByLabel('Дата отчёта').fill('2026-12-07')
  await expect(page.getByText('За этот день чеков пока нет.')).toBeVisible({timeout:30000})
  await page.getByRole('button',{name:'Импорт данных'}).click()
  const upload = async () => {
    await page.locator('input[type=file]').setInputFiles('demo/example-receipt.json')
    await page.getByRole('button',{name:'Загрузить',exact:true}).click()
  }
  await upload()
  await expect(page.getByText(/Сохранено в облаке/)).toBeVisible({timeout:15000})
  await upload()
  await expect(page.getByText(/добавлено 0, повторов 1/)).toBeVisible()
  await page.getByRole('button',{name:'К отчётам'}).click()
  await expect(page.locator('.report-stats')).toContainText('290')
  const details = page.url()
  await page.reload()
  await expect(page.locator('.report-stats')).toContainText('290',{timeout:30000})
  await page.getByRole('link',{name:'Выйти',exact:true}).click()
  await expect(page.locator('.report-stats')).toContainText('166')
  await page.goto(details)
  await expect(page.getByRole('link',{name:'Войти через ChatGPT'})).toBeVisible()
  await expect(page.getByText(name)).toHaveCount(0)
  const other=await browser.newPage({baseURL:base,viewport:{width:375,height:810}})
  await login(other)
  await expect(other.getByRole('heading',{name})).toBeVisible()
  await other.goto(details)
  await expect(other.locator('.report-stats')).toContainText('290',{timeout:30000})
  await other.getByRole('button',{name:'Меню',exact:true}).click()
  await expect(other.getByText('Латте',{exact:true})).toBeVisible()
  expect(await other.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await other.close()
  expect(errors).toEqual([])
})
