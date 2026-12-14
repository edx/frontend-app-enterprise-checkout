import { getConfig } from '@edx/frontend-platform/config';
import { FormattedMessage } from '@edx/frontend-platform/i18n';
import { Card } from '@openedx/paragon';
import React from 'react';

import { ExternalLink } from '@/components/ExternalLink';
import { DEFAULT_COMPARE_ENTERPRISE_PLANS_URL } from '@/constants/checkout';

const renderStrong = (chunks: React.ReactNode) => <strong>{chunks}</strong>;

const ComparePlansBox = () => {
  const comparePlansUrl = getConfig().COMPARE_ENTERPRISE_PLANS_URL || DEFAULT_COMPARE_ENTERPRISE_PLANS_URL;
  const comparePlansLink = (
    <ExternalLink href={comparePlansUrl}>
      <FormattedMessage
        id="checkout.purchaseSummary.comparePlans.link"
        defaultMessage="Compare plans"
        description="Link text for compare plans"
      />
    </ExternalLink>
  );

  return (
    <Card className="bg-light-300 ssp-box border border-light-400 p-4.5" style={{ width: 'min(100%, 401px)', minHeight: '120px' }}>
      <Card.Body className="p-0">
        <p className="mb-0">
          <FormattedMessage
            id="checkout.purchaseSummary.comparePlans.text"
            defaultMessage="<strong>Not sure which plan is right for you? </strong>{comparePlansLink}"
            description="Prompt and link to compare plans in essentials purchase summary"
            values={{
              strong: renderStrong,
              comparePlansLink,
            }}
          />
        </p>
      </Card.Body>
    </Card>
  );
};

export default ComparePlansBox;
