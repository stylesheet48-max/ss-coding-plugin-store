const path = require('node:path');
const nodeMailer = require('nodemailer');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Send notification email
 * @param {string} email
 * @param {string} name
 * @param {string} subject
 * @param {string} message
 */
async function sendEmail(email, name, subject, message) {
  const port = Number(process.env.EMAIL_PORT || 465);
  const transporter = nodeMailer.createTransport({
    host: process.env.EMAIL_HOST,
    port,
    secure: port === 465,
    auth: {
      user: process.env.EMAIL_USERNAME,
      pass: process.env.EMAIL_PASSWORD,
    },
  });

  const fromAddress = process.env.EMAIL_FROM || `"SS Coding Plugin Store" <${process.env.EMAIL_USERNAME || 'noreply@sscoding.local'}>`;

  const mailOptions = {
    from: fromAddress,
    to: email,
    subject,
    html: `<div style="background-color:#f1f5f9;padding:40px 20px">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden">
    <div style="padding:32px 40px 0 40px">
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
        <div style="font-size:20px;font-weight:600;color:#2563eb;line-height:1.3">SS Coding Plugin Store</div>
      </div>
      <div style="height:1px;background:#f1f5f9;margin:24px 0"></div>
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;color:#1e293b;line-height:1.7">
        Hi ${name},
      </div>
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;color:#475569;line-height:1.7;padding-top:12px">
        ${message}
      </div>
      <div style="height:1px;background:#f1f5f9;margin-top:28px"></div>
    </div>
    <div style="padding:20px 40px 32px 40px">
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:13px;color:#94a3b8;line-height:1.5">
        <strong>SS Coding</strong> Plugin Store
      </div>
      <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:11px;color:#cbd5e1;line-height:1.5;margin-top:4px">
        This is an auto-generated email. Please do not reply.
      </div>
    </div>
  </div>
</div>`,
  };

  if (process.env.NODE_ENV === 'development') {
    console.log('Email:', mailOptions);
    return { messageId: 'development' };
  }
  const info = await transporter.sendMail(mailOptions);
  return info;
}

module.exports = sendEmail;
