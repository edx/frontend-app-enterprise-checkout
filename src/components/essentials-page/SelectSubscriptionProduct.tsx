import { getConfig } from '@edx/frontend-platform/config';
import { defineMessages, useIntl } from '@edx/frontend-platform/i18n';
import { Button, Col, Row, Stack } from '@openedx/paragon';
import { Helmet } from 'react-helmet';

import { DEFAULT_COMPARE_ENTERPRISE_PLANS_URL } from '@/constants/checkout';

const messages = defineMessages({
  title: {
    id: 'essentials.selectSubscriptionProduct.title',
    defaultMessage: 'Select a Subscription Product',
    description: 'Title shown when the Essentials checkout is opened without a valid subscription product',
  },
  body: {
    id: 'essentials.selectSubscriptionProduct.body',
    defaultMessage: 'A subscription product must be selected before you can proceed to checkout. Please choose a plan to continue.',
    description: 'Body text shown when the Essentials checkout is opened without a valid subscription product',
  },
  cta: {
    id: 'essentials.selectSubscriptionProduct.cta',
    defaultMessage: 'View Subscription Plans',
    description: 'Button that takes the user to the subscription plans page to choose a product',
  },
});

/** Replaces the Essentials checkout (no form or sidebar) when the product_key is invalid or missing. */
const SelectSubscriptionProduct = () => {
  const intl = useIntl();
  const title = intl.formatMessage(messages.title);
  const comparePlansUrl = getConfig().COMPARE_ENTERPRISE_PLANS_URL || DEFAULT_COMPARE_ENTERPRISE_PLANS_URL;

  return (
    <Row>
      <Col md={12} lg={8}>
        <Helmet title={title} />
        <Stack gap={4} className="py-5" data-testid="select-subscription-product">
          <h1>{title}</h1>
          <p>{intl.formatMessage(messages.body)}</p>
          <div>
            <Button variant="primary" href={comparePlansUrl}>
              {intl.formatMessage(messages.cta)}
            </Button>
          </div>
        </Stack>
      </Col>
    </Row>
  );
};

export default SelectSubscriptionProduct;
