import { Router } from 'express';
import { getSalesReport, getProductsReport, getRecipesWeeklyReport, getSalesTrendsReport, getOrdersSummaryReport } from '../../controllers/reportController';

const router = Router();

router.get('/sales', getSalesReport);
router.get('/products', getProductsReport);
router.get('/recipes-weekly', getRecipesWeeklyReport);
router.get('/sales-trends', getSalesTrendsReport);
router.get('/orders-summary', getOrdersSummaryReport);

export default router;
